const express = require('express');
const cors = require('cors');
const https = require('https');
const jwt = require('jsonwebtoken');

const app = express();

// ── CORS explícito — acepta Vercel, preview deploys y localhost ──
const ALLOWED_ORIGINS = [
  'https://gata-psi.vercel.app',
  'https://gata-psi.vercel.app/',
  'http://localhost:5173',
  'http://localhost:3000',
];
app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    if (origin.endsWith('.vercel.app') || ALLOWED_ORIGINS.includes(origin)) {
      return callback(null, true);
    }
    callback(new Error(`CORS bloqueado: ${origin}`));
  },
  credentials: true,
  methods: ['GET','POST','PUT','DELETE','PATCH','OPTIONS'],
  allowedHeaders: ['Content-Type','x-app-password','Authorization'],
}));
app.options('*', cors());

app.use(express.json({ limit: '10mb' }));

// ── Variables de entorno ──
const API_KEY        = process.env.ANTHROPIC_API_KEY;
const APP_PASSWORD   = process.env.APP_PASSWORD;
const JWT_SECRET     = process.env.JWT_SECRET || 'agata-secret-fallback-dev';
const SUPABASE_URL   = process.env.SUPABASE_URL;
const SUPABASE_KEY   = process.env.SUPABASE_KEY;
const PORT           = process.env.PORT || 3001;

if (!API_KEY) {
  console.error('❌ ERROR: ANTHROPIC_API_KEY no configurada');
  process.exit(1);
}

// ── Health check ──
app.get('/',       (req, res) => res.json({ status: 'ok', app: 'Agata CRM' }));
app.get('/health', (req, res) => res.json({ status: 'ok' }));

// ── Helper: llamada a Supabase Auth API ──
function supabaseAuth(email, password) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ email, password });
    const url = new URL(`${SUPABASE_URL}/auth/v1/token?grant_type=password`);
    const options = {
      hostname: url.hostname,
      path: url.pathname + url.search,
      method: 'POST',
      headers: {
        'Content-Type':  'application/json',
        'apikey':        SUPABASE_KEY,
        'Content-Length': Buffer.byteLength(body),
      }
    };
    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, data: JSON.parse(data) }); }
        catch (e) { resolve({ status: res.statusCode, data: null }); }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

// ── Login: Supabase Auth + fallback APP_PASSWORD ──
app.post('/api/login', async (req, res) => {
  const { email, password } = req.body || {};

  // Fallback: login con APP_PASSWORD (sin email) — compatibilidad durante transición
  if (!email && password) {
    if (password !== APP_PASSWORD) {
      return res.status(401).json({ error: 'Contraseña incorrecta' });
    }
    const token = jwt.sign({ app: 'agata', v: 1, user_id: null, email: 'legacy' }, JWT_SECRET, { expiresIn: '8h' });
    return res.json({ token, email: 'legacy', user_id: null });
  }

  // Login principal vía Supabase Auth
  if (!email || !password) {
    return res.status(400).json({ error: 'Email y contraseña requeridos' });
  }

  try {
    const r = await supabaseAuth(email, password);
    if (r.status !== 200 || !r.data?.access_token) {
      return res.status(401).json({ error: 'Credenciales incorrectas' });
    }
    const supaUser = r.data.user;
    const token = jwt.sign(
      { app: 'agata', v: 2, user_id: supaUser.id, email: supaUser.email },
      JWT_SECRET,
      { expiresIn: '8h' }
    );
    res.json({ token, email: supaUser.email, user_id: supaUser.id });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── Middleware: verificar JWT e inyectar userId ──
app.use('/api', (req, res, next) => {
  if (req.path === '/fx' || req.path === '/login') return next();
  const auth = req.headers['authorization'] || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Token requerido' });
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.userId  = decoded.user_id  || null;
    req.userEmail = decoded.email  || null;
    next();
  } catch(e) {
    return res.status(401).json({ error: 'Token inválido o expirado' });
  }
});

// ── Helper: llamada a Supabase REST API ──
function supabaseRequest(method, path, body = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(`${SUPABASE_URL}/rest/v1${path}`);
    const options = {
      hostname: url.hostname,
      path: url.pathname + url.search,
      method,
      headers: {
        'Content-Type':  'application/json',
        'apikey':        SUPABASE_KEY,
        'Authorization': `Bearer ${SUPABASE_KEY}`,
        'Prefer':        'return=representation',
      }
    };
    if (body) options.headers['Content-Length'] = Buffer.byteLength(JSON.stringify(body));

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, data: data ? JSON.parse(data) : null }); }
        catch (e) { resolve({ status: res.statusCode, data: null, raw: data }); }
      });
    });
    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

// ── CRUD Empresas ──

// GET /api/empresas — obtener por usuario
app.get('/api/empresas', async (req, res) => {
  try {
    let path = '/empresas?order=created_at.desc';
    if (req.userId) path += `&asignado_a=eq.${req.userId}`;
    const r = await supabaseRequest('GET', path);
    res.status(r.status).json(r.data || []);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/empresas — crear o reemplazar (upsert)
app.post('/api/empresas', async (req, res) => {
  try {
    const empresa = req.body;
    // Asignar al usuario actual si no tiene asignado_a
    if (req.userId && !empresa.asignado_a) {
      empresa.asignado_a = req.userId;
    }
    const r = await supabaseRequest('POST', '/empresas?on_conflict=id', empresa);
    res.status(r.status).json(r.data);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// PUT /api/empresas/:id — actualizar
app.put('/api/empresas/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const r = await supabaseRequest('PATCH', `/empresas?id=eq.${id}`, req.body);
    res.status(r.status).json(r.data);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// DELETE /api/empresas/:id — eliminar
app.delete('/api/empresas/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const r = await supabaseRequest('DELETE', `/empresas?id=eq.${id}`);
    res.status(r.status).json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── CRUD Interacciones ──

app.get('/api/interacciones/:empresa_id', async (req, res) => {
  try {
    const r = await supabaseRequest('GET', `/interacciones?empresa_id=eq.${req.params.empresa_id}&order=fecha.desc`);
    res.status(r.status).json(r.data || []);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/interacciones', async (req, res) => {
  try {
    const body = { ...req.body };
    if (req.userId) body.user_id = req.userId;
    const r = await supabaseRequest('POST', '/interacciones', body);
    res.status(r.status).json(r.data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.put('/api/interacciones/:id', async (req, res) => {
  try {
    const r = await supabaseRequest('PATCH', `/interacciones?id=eq.${req.params.id}`, req.body);
    res.status(r.status).json(r.data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/interacciones/:id', async (req, res) => {
  try {
    const r = await supabaseRequest('DELETE', `/interacciones?id=eq.${req.params.id}`);
    res.status(r.status).json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/recordatorios-pendientes — todos los recordatorios no completados
app.get('/api/recordatorios-pendientes', async (req, res) => {
  try {
    let path = '/interacciones?es_recordatorio=eq.true&completado=eq.false&fecha_programada=not.is.null&select=*,empresas(id,nombre,estatus)&order=fecha_programada.asc';
    // Filtrar por usuario si está autenticado y tiene user_id
    if (req.userId) path += `&user_id=eq.${req.userId}`;
    const r = await supabaseRequest('GET', path);
    if (r.status !== 200) return res.status(r.status).json(r.data);
    const result = (r.data || []).map(i => ({
      ...i,
      empresaNombre:  i.empresas?.nombre  || '',
      empresaEstatus: i.empresas?.estatus || '',
    }));
    res.json(result);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/sin-contacto — empresas con más de 7 días sin interacción
app.get('/api/sin-contacto', async (req, res) => {
  try {
    const hace7dias = new Date();
    hace7dias.setDate(hace7dias.getDate() - 7);
    const fechaCorte = hace7dias.toISOString();

    const r = await supabaseRequest(
      'GET',
      `/interacciones?es_recordatorio=eq.false&select=empresa_id,fecha&order=fecha.desc&limit=5000`
    );
    if (r.status !== 200) return res.status(r.status).json(r.data);

    const ultimaPorEmpresa = {};
    (r.data || []).forEach(i => {
      if (!ultimaPorEmpresa[i.empresa_id]) {
        ultimaPorEmpresa[i.empresa_id] = i.fecha;
      }
    });

    res.json(ultimaPorEmpresa);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/empresas/bulk — insertar muchas a la vez (migración)
app.post('/api/empresas/bulk', async (req, res) => {
  try {
    const empresas = Array.isArray(req.body) ? req.body : req.body.empresas;
    if (!Array.isArray(empresas) || !empresas.length) {
      return res.status(400).json({ error: 'Array empresas requerido' });
    }
    const chunkSize = 100;
    for (let i = 0; i < empresas.length; i += chunkSize) {
      const chunk = empresas.slice(i, i + chunkSize);
      const r = await supabaseRequest('POST', '/empresas?on_conflict=id', chunk);
      if (r.status >= 400) {
        console.error('Error bulk chunk:', r.data);
      }
    }
    res.json({ ok: true, count: empresas.length });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── Proxy FX híbrido: Banxico FIX (scraping HTML) + ExchangeRate-API ──
let fxCache = { ts: 0, data: null };
const FX_CACHE_MS = 60 * 60 * 1000;

function httpsGet(hostname, path, headers = {}) {
  return new Promise((resolve) => {
    const req = https.request({
      hostname, path, method: 'GET',
      headers: { 'Accept': '*/*', 'User-Agent': 'Mozilla/5.0', ...headers }
    }, (r) => {
      let data = '';
      r.on('data', c => data += c);
      r.on('end', () => resolve(data));
    });
    req.on('error', () => resolve(''));
    req.end();
  });
}

app.get('/api/fx', async (req, res) => {
  try {
    const ahora = Date.now();
    if (fxCache.ts && (ahora - fxCache.ts) < FX_CACHE_MS && fxCache.data) {
      return res.json({ ...fxCache.data, cached: true });
    }

    const [banxicoHtml, mercadoRaw] = await Promise.all([
      httpsGet('www.banxico.org.mx', '/tipcamb/tipCamMIAction.do?idioma=sp'),
      httpsGet('open.er-api.com', '/v6/latest/USD', { 'Accept': 'application/json' }),
    ]);

    let fixUsdMxn = null;
    let fixFecha = null;
    try {
      const filas = banxicoHtml.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) || [];
      for (const fila of filas) {
        const fechaM = fila.match(/(\d{2}\/\d{2}\/\d{4})/);
        const valorM = fila.match(/>\s*(1[5-9]\.\d{4}|2[0-5]\.\d{4})\s*</);
        if (fechaM && valorM) {
          const valor = parseFloat(valorM[1]);
          if (valor > 15 && valor < 25) {
            fixUsdMxn = valor;
            const [d, m, y] = fechaM[1].split('/');
            const meses = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
            fixFecha = `${d} ${meses[parseInt(m)-1]} ${y}`;
            break;
          }
        }
      }
    } catch {}

    let usdMxn = null, eurMxn = null, usdEur = null;
    try {
      const mercado = JSON.parse(mercadoRaw);
      if (mercado?.result === 'success') {
        usdMxn = mercado.rates.MXN;
        const eur = mercado.rates.EUR;
        eurMxn = usdMxn / eur;
        usdEur = 1 / eur;
      }
    } catch {}

    if (!fixUsdMxn && !usdMxn) {
      return res.status(503).json({ error: 'No se pudo obtener tipo de cambio' });
    }

    const resultado = {
      fixUsdMxn: fixUsdMxn || null,
      fixFecha: fixFecha || null,
      usdMxn: usdMxn || fixUsdMxn,
      eurMxn: eurMxn || null,
      usdEur: usdEur || null,
      fuente: fixFecha ? 'Banxico + ExchangeRate-API' : 'ExchangeRate-API',
      ts: ahora,
    };

    fxCache = { ts: ahora, data: resultado };
    res.json(resultado);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── Sesión M: Historial de cambios por empresa ──
app.post('/api/cambios-empresa', async (req, res) => {
  try {
    const { empresa_id, campo, valor_anterior, valor_nuevo } = req.body;
    if (!empresa_id || !campo || !valor_nuevo) return res.status(400).json({ error: 'Campos requeridos' });
    const r = await supabaseRequest('POST', '/cambios_empresa', {
      empresa_id: parseInt(empresa_id), campo, valor_anterior: valor_anterior || null, valor_nuevo
    });
    res.status(201).json(r.data || { ok: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/cambios-empresa/:empresa_id', async (req, res) => {
  try {
    const id = req.params.empresa_id;
    const r = await supabaseRequest('GET', `/cambios_empresa?empresa_id=eq.${id}&order=fecha.desc&limit=50`);
    if (r.status !== 200) return res.status(r.status).json(r.data);
    res.json(r.data || []);
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// ── Tracking: eventos de mensajes generados ──
app.post('/api/tracking/mensaje', async (req, res) => {
  try {
    const { empresa_id, tipo, canal, etapa, objetivo, accion } = req.body;
    if (!empresa_id || !accion) return res.status(400).json({ error: 'empresa_id y accion requeridos' });
    const registro = {
      empresa_id: parseInt(empresa_id),
      tipo:       tipo    || 'mensaje',
      canal:      canal   || 'whatsapp',
      etapa:      etapa   || 'sin_contactar',
      objetivo:   objetivo || 'primer_contacto',
      accion,
      timestamp:  new Date().toISOString(),
    };
    if (req.userId) registro.user_id = req.userId;
    const r = await supabaseRequest('POST', '/mensajes_ia', registro);
    res.status(r.status >= 400 ? r.status : 201).json(r.data || { ok: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// ── Sesiones de análisis ──
app.post('/api/sesiones-analisis', async (req, res) => {
  try {
    const { empresa_id, empresa_nombre, score, perfil_fx, fx_nivel, origen, guardado_crm } = req.body;
    if (!empresa_nombre || !origen) return res.status(400).json({ error: 'empresa_nombre y origen requeridos' });
    const registro = {
      empresa_nombre,
      score:        score        ?? null,
      perfil_fx:    perfil_fx    || null,
      fx_nivel:     fx_nivel     || null,
      origen,
      guardado_crm: guardado_crm ?? false,
    };
    if (empresa_id) registro.empresa_id = parseInt(empresa_id);
    if (req.userId) registro.user_id = req.userId;
    const r = await supabaseRequest('POST', '/sesiones_analisis', registro);
    res.status(r.status >= 400 ? r.status : 201).json(r.data || { ok: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/sesiones-analisis', async (req, res) => {
  try {
    const { fecha, origen } = req.query;
    let path = '/sesiones_analisis?order=created_at.desc&limit=200';
    if (fecha) {
      const inicio = `${fecha}T00:00:00`;
      const fin    = `${fecha}T23:59:59`;
      path += `&created_at=gte.${inicio}&created_at=lte.${fin}`;
    }
    if (origen && origen !== 'todos') path += `&origen=eq.${origen}`;
    const r = await supabaseRequest('GET', path);
    res.status(r.status).json(r.data || []);
  } catch(e) { res.status(500).json({ error: e.message }); }
});

app.patch('/api/sesiones-analisis/:id/guardado', async (req, res) => {
  try {
    const r = await supabaseRequest('PATCH', `/sesiones_analisis?id=eq.${req.params.id}`, { guardado_crm: true });
    res.status(r.status).json(r.data || { ok: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// ── B0: Verificación de riesgo legal SAT 69-B / OFAC ──
// Llamada independiente al modelo con prompt ultra-enfocado de 1 búsqueda
app.post('/api/verificar-riesgo', (req, res) => {
  const { nombre } = req.body || {};
  if (!nombre) return res.status(400).json({ error: 'nombre requerido' });

  // Normalizar a Title Case para mejorar resultados de búsqueda
  const nombreNorm = nombre.toLowerCase().replace(/\b\w/g, c => c.toUpperCase());

  const payload = {
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 150,
    system: `Eres un verificador de riesgo legal. Haz UNA sola búsqueda con el nombre exacto que te den. Analiza si aparece en sat.gob.mx o dof.gob.mx como empresa en lista 69-B/EFOS, o en listas OFAC. Responde ÚNICAMENTE con JSON: {"riesgo_legal":false,"motivo_riesgo":null}. riesgo_legal=true SOLO si el nombre aparece EXACTAMENTE en sat.gob.mx, dof.gob.mx o OFAC como empresa de facturas simuladas o sancionada. Coincidencias parciales o menciones genéricas = false.`,
    tools: [{ type: 'web_search_20250305', name: 'web_search' }],
    messages: [{ role: 'user', content: `Verifica lista negra: "${nombreNorm}"` }],
  };

  const body = JSON.stringify(payload);
  const options = {
    hostname: 'api.anthropic.com',
    path: '/v1/messages',
    method: 'POST',
    headers: {
      'Content-Type':      'application/json',
      'x-api-key':         API_KEY,
      'anthropic-version': '2023-06-01',
      'anthropic-beta':    'web-search-2025-03-05',
      'Content-Length':    Buffer.byteLength(body),
    },
  };

  const apiReq = https.request(options, (apiRes) => {
    let data = '';
    apiRes.on('data', chunk => data += chunk);
    apiRes.on('end', () => {
      try {
        const parsed = JSON.parse(data);
        const txt = (parsed.content || []).filter(b => b.type === 'text').map(b => b.text || '').join('');
        const m = txt.match(/\{[\s\S]*\}/);
        if (!m) return res.json({ riesgo_legal: false, motivo_riesgo: null });
        try {
          const r = JSON.parse(m[0]);
          res.json({ riesgo_legal: !!r.riesgo_legal, motivo_riesgo: r.motivo_riesgo || null });
        } catch {
          res.json({ riesgo_legal: false, motivo_riesgo: null });
        }
      } catch (e) {
        res.json({ riesgo_legal: false, motivo_riesgo: null });
      }
    });
  });

  apiReq.on('error', () => res.json({ riesgo_legal: false, motivo_riesgo: null }));
  apiReq.write(body);
  apiReq.end();
});

// ── Proxy hacia Anthropic ──
app.post('/api/analyze', (req, res) => {
  const body = JSON.stringify(req.body);
  const options = {
    hostname: 'api.anthropic.com',
    path: '/v1/messages',
    method: 'POST',
    headers: {
      'Content-Type':      'application/json',
      'x-api-key':         API_KEY,
      'anthropic-version': '2023-06-01',
      'anthropic-beta':    'web-search-2025-03-05',
      'Content-Length':    Buffer.byteLength(body)
    }
  };

  const apiReq = https.request(options, (apiRes) => {
    let data = '';
    apiRes.on('data', chunk => data += chunk);
    apiRes.on('end', () => {
      try { res.status(apiRes.statusCode).json(JSON.parse(data)); }
      catch (e) { res.status(500).json({ error: 'Error parseando respuesta', raw: data }); }
    });
  });

  apiReq.on('error', (e) => {
    console.error('Error conectando a Anthropic:', e.message);
    res.status(500).json({ error: e.message });
  });

  apiReq.write(body);
  apiReq.end();
});

app.listen(PORT, () => console.log(`✅ Agata Backend corriendo en puerto ${PORT}`));
process.on('uncaughtException', err => console.error('Error:', err.message));
