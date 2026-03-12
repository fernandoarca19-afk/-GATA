const express = require('express');
const cors = require('cors');
const https = require('https');

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));

// ── Variables de entorno (configuradas en Railway, nunca hardcodeadas) ──
const API_KEY      = process.env.ANTHROPIC_API_KEY;
const APP_PASSWORD = process.env.APP_PASSWORD;
const PORT         = process.env.PORT || 3001;

if (!API_KEY) {
  console.error('❌ ERROR: ANTHROPIC_API_KEY no configurada');
  process.exit(1);
}

// ── Health check (sin auth, para Railway) ──
app.get('/',       (req, res) => res.json({ status: 'ok', app: 'Agata CRM' }));
app.get('/health', (req, res) => res.json({ status: 'ok' }));

// ── Middleware: verificar password en cada request a /api ──
app.use('/api', (req, res, next) => {
  if (APP_PASSWORD && req.headers['x-app-password'] !== APP_PASSWORD) {
    return res.status(401).json({ error: 'No autorizado' });
  }
  next();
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
      try {
        res.status(apiRes.statusCode).json(JSON.parse(data));
      } catch (e) {
        res.status(500).json({ error: 'Error parseando respuesta', raw: data });
      }
    });
  });

  apiReq.on('error', (e) => {
    console.error('Error conectando a Anthropic:', e.message);
    res.status(500).json({ error: e.message });
  });

  apiReq.write(body);
  apiReq.end();
});

app.listen(PORT, () => {
  console.log(`✅ Agata Backend corriendo en puerto ${PORT}`);
});

process.on('uncaughtException', err => console.error('Error:', err.message));
