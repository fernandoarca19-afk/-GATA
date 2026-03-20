const express = require('express');
const cors = require('cors');
const https = require('https');

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));

// ── Variables de entorno ──
const API_KEY        = process.env.ANTHROPIC_API_KEY;
const APP_PASSWORD   = process.env.APP_PASSWORD;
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

// ── Middleware: verificar password ──
app.use('/api', (req, res, next) => {
  if (APP_PASSWORD && req.headers['x-app-password'] !== APP_PASSWORD) {
    return res.status(401).json({ error: 'No autorizado' });
  }
  next();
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
        'Prefer':        method === 'POST' ? 'return=representation' : 'return=representation',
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

// GET /api/empresas — obtener todas
app.get('/api/empresas', async (req, res) => {
  try {
    const r = await supabaseRequest('GET', '/empresas?order=created_at.desc');
    res.status(r.status).json(r.data || []);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/empresas — crear o reemplazar (upsert)
app.post('/api/empresas', async (req, res) => {
  try {
    const empresa = req.body;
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
    const r = await supabaseRequest('POST', '/interacciones', req.body);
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

// POST /api/empresas/bulk — insertar muchas a la vez (migración)
app.post('/api/empresas/bulk', async (req, res) => {
  try {
    const empresas = Array.isArray(req.body) ? req.body : req.body.empresas;
    if (!Array.isArray(empresas) || !empresas.length) {
      return res.status(400).json({ error: 'Array empresas requerido' });
    }
    // Supabase espera el array directo, en chunks de 100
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

// ── Proxy FX: tipo de cambio en tiempo real via Wise ──
app.get('/api/fx', async (req, res) => {
  const fetchRate = (source, target) => new Promise((resolve) => {
    const options = {
      hostname: 'wise.com',
      path: `/rates/live?source=${source}&target=${target}`,
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; AgataFX/1.0)',
        'Accept': 'application/json',
      }
    };
    const request = https.request(options, (r) => {
      let data = '';
      r.on('data', chunk => data += chunk);
      r.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch { resolve(null); }
      });
    });
    request.on('error', () => resolve(null));
    request.end();
  });

  try {
    const [usdMxn, eurMxn, usdEur] = await Promise.all([
      fetchRate('USD', 'MXN'),
      fetchRate('EUR', 'MXN'),
      fetchRate('USD', 'EUR'),
    ]);

    if (usdMxn?.rate && eurMxn?.rate && usdEur?.rate) {
      return res.json({
        usdMxn: usdMxn.rate,
        eurMxn: eurMxn.rate,
        usdEur: usdEur.rate,
        fuente: 'Wise',
        ts: Date.now()
      });
    }

    // Fallback: ExchangeRate-API
    const fallback = await new Promise((resolve) => {
      const options = {
        hostname: 'open.er-api.com',
        path: '/v6/latest/USD',
        method: 'GET',
        headers: { 'Accept': 'application/json' }
      };
      const r = https.request(options, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => { try { resolve(JSON.parse(data)); } catch { resolve(null); } });
      });
      r.on('error', () => resolve(null));
      r.end();
    });

    if (fallback?.result === 'success') {
      const mxn = fallback.rates.MXN;
      const eur = fallback.rates.EUR;
      return res.json({
        usdMxn: mxn,
        eurMxn: mxn / eur,
        usdEur: 1 / eur,
        fuente: 'ExchangeRate-API',
        ts: Date.now()
      });
    }

    res.status(503).json({ error: 'No se pudo obtener tipo de cambio' });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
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
