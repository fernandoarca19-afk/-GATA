import { useState, useRef, useMemo, useEffect, useCallback } from "react";

// ─────────────────────────────────────────────
// CONSTANTS & CONFIG
// ─────────────────────────────────────────────
const BACKEND_URL = "https://gata-production.up.railway.app";

// ── Token JWT en memoria (nunca en localStorage) ──
let _sessionToken = null;
const getToken = () => _sessionToken;
const setToken = (t) => { _sessionToken = t; };
const clearToken = () => { _sessionToken = null; };

// ── Helper para llamadas al backend con auth JWT ──
async function apiFetch(path, options = {}) {
  const token = getToken();
  const res = await fetch(`${BACKEND_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { "Authorization": `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  if (res.status === 401) {
    clearToken();
    window.dispatchEvent(new CustomEvent("agata:session_expired"));
    throw new Error("Sesión expirada");
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `HTTP ${res.status}`);
  }
  return res.json();
}

// ── Registrar cambio en historial de empresa ──
async function registrarCambio(empresa_id, campo, valor_anterior, valor_nuevo) {
  if (valor_anterior === valor_nuevo) return; // sin cambio real
  if (!empresa_id) return;
  try {
    await apiFetch('/api/cambios-empresa', { method: 'POST', body: {
      empresa_id, campo,
      valor_anterior: valor_anterior != null ? String(valor_anterior) : null,
      valor_nuevo: String(valor_nuevo)
    }});
  } catch(e) { console.warn('No se pudo registrar cambio:', e.message); }
}

const ESTATUS_CFG = {
  caliente:   { label: "Caliente",   emoji: "🔥", bg: "rgba(249,115,22,0.12)", border: "rgba(249,115,22,0.35)", text: "#fb923c" },
  frio:       { label: "Frío",       emoji: "🧊", bg: "rgba(59,130,246,0.12)",  border: "rgba(59,130,246,0.35)",  text: "#60a5fa" },
  contactado: { label: "Contactado", emoji: "📞", bg: "rgba(34,197,94,0.12)",   border: "rgba(34,197,94,0.35)",   text: "#4ade80" },
  descartado: { label: "Descartado", emoji: "✖",  bg: "rgba(113,113,122,0.12)", border: "rgba(113,113,122,0.35)", text: "#71717a" },
};

const SCORE_LEVEL = (s) => s >= 65 ? { label: "Alto", color: "#22c55e", emoji: "🔥" }
                         : s >= 35 ? { label: "Medio", color: "#0891b2", emoji: "⚡" }
                         :           { label: "Bajo",  color: "#ef4444", emoji: "❄️" };

// ── Clasificación A/B/C — basada en score + perfil FX + estatus ──
const CLASIFICACION_ABC = (empresa) => {
  const score = empresa.score ?? 0;
  const fx = empresa.analisis?.perfil_fx || empresa.perfil_fx || null;
  const fxProb = empresa.analisis?.fx_probabilidad ?? 0;
  const fxNivel = empresa.analisis?.fx_nivel || null;
  const estatus = empresa.estatus || "frio";

  // Descartadas → fuera de clasificación
  if (estatus === "descartado") return null;

  // Puntuación compuesta: score (60%) + bonus FX (30%) + bonus estatus (10%)
  let pts = score * 0.6;

  // Bonus por perfil FX
  if (fx === "mixto") pts += fxProb * 0.35;
  else if (fx === "inbound" || fx === "outbound") pts += fxProb * 0.28;

  // Bonus por nivel FX
  if (fxNivel === "alto") pts += 12;
  else if (fxNivel === "medio") pts += 6;

  // Bonus por estatus
  if (estatus === "caliente") pts += 8;
  else if (estatus === "contactado" || estatus === "negociando") pts += 5;
  else if (estatus === "propuesta" || estatus === "cerrado") pts += 10;

  // Rango de facturación estimado basado en fx_volumen y score
  const fxVol = empresa.analisis?.fx_volumen_estimado || "";
  let facturacion = "No estimado";
  if (fxVol.includes("+1M") || fxVol.includes("1M") || fxNivel === "alto") facturacion = "+$1M USD/mes";
  else if (fxVol.includes("500K") || fxVol.includes("1M") || fxNivel === "medio") facturacion = "$200K–$1M USD/mes";
  else if (fxNivel === "bajo" || fxProb > 0) facturacion = "<$200K USD/mes";

  if (pts >= 72) return { clase: "A", label: "Clase A", color: "#22c55e", bg: "rgba(34,197,94,0.12)", border: "rgba(34,197,94,0.35)", emoji: "⭐", desc: "Alta oportunidad — contactar esta semana", facturacion };
  if (pts >= 45) return { clase: "B", label: "Clase B", color: "#0891b2", bg: "rgba(8,145,178,0.12)", border: "rgba(8,145,178,0.35)", emoji: "🔶", desc: "Oportunidad media — dar seguimiento", facturacion };
  return        { clase: "C", label: "Clase C", color: "#888780", bg: "rgba(136,135,128,0.12)", border: "rgba(136,135,128,0.35)", emoji: "🔹", desc: "Baja prioridad — monitorear", facturacion };
};

const SECTORES = ["Manufactura","Exportación","Comercio","Farmacéutico","Automotriz","Tecnología","Alimentos","Textil","Químico","Logística","Otro"];

const SAMPLE = [
  { id: 1, nombre: "INDUSTRIAS MARINO SA DE CV", telefono: "55 1234 5678", correo: "contacto@marino.com.mx", contacto: "Lic. García", sector: "Manufactura", estatus: "caliente", veritrade: true, notas: "Importa maquinaria EU", fecha: "2025-01-10", score: 82 },
  { id: 2, nombre: "GRUPO EXPORTA MX SA DE CV", telefono: "55 9876 5432", correo: "", contacto: "CFO Rodríguez", sector: "Exportación", estatus: "frio", veritrade: true, notas: "", fecha: "2025-01-05", score: 71 },
  { id: 3, nombre: "COMERCIALIZADORA DELTA", telefono: "33 4567 8901", correo: "delta@delta.mx", contacto: "", sector: "Comercio", estatus: "contactado", veritrade: false, notas: "Pendiente Veritrade", fecha: "2025-02-01", score: null },
  { id: 4, nombre: "FARMACEUTICA REAL SA DE CV", telefono: "81 2345 6789", correo: "finanzas@freal.com", contacto: "Dir. López", sector: "Farmacéutico", estatus: "descartado", veritrade: false, notas: "No opera en USD", fecha: "2024-12-20", score: 18 },
  { id: 5, nombre: "AUTOMOTRIZ DEL NORTE SA", telefono: "81 8765 4321", correo: "compras@autonorte.mx", contacto: "Contador Herrera", sector: "Automotriz", estatus: "caliente", veritrade: true, notas: "Compra refacciones USA", fecha: "2025-02-15", score: 88 },
];

// ─────────────────────────────────────────────
// UTILITIES
// ─────────────────────────────────────────────
// Parsear CSV respetando campos entre comillas con comas internas
function parseCsvLine(line) {
  const cols = [];
  let cur = "", inQ = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') { inQ = !inQ; }
    else if (c === "," && !inQ) { cols.push(cur.trim()); cur = ""; }
    else cur += c;
  }
  cols.push(cur.trim());
  return cols.map(v => v.replace(/^"|"$/g, "").trim());
}

function parseCsv(text) {
  const lines = text.trim().split("\n").filter(l => l.trim());
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]).map(h => h.toLowerCase());
  const hoy = new Date().toISOString().split("T")[0];
  return lines.slice(1).map(line => {
    const cols = parseCsvLine(line);
    const obj = {
      estatus: "frio", veritrade: false, notas: "", sector: "Otro",
      fecha: hoy, score: null, correo: "", contacto: "",
      telefono: "", ciudad: "", estado: "", website: "", etapa: "sin_contactar"
    };
    headers.forEach((h, idx) => {
      const val = cols[idx] || "";
      if (!val) return;
      if (h.includes("nombre") || h.includes("empresa") || h === "razon_social") obj.nombre = val;
      else if (h.includes("tel") || h.includes("phone")) obj.telefono = val;
      else if (h.includes("correo") || h.includes("email") || h.includes("mail")) obj.correo = val;
      else if (h.includes("contacto") || h.includes("contact")) obj.contacto = val;
      else if (h.includes("sector") || h.includes("giro") || h.includes("industria")) obj.sector = val;
      else if (h.includes("ciudad") || h.includes("city")) obj.ciudad = val;
      else if (h.includes("estado") || h.includes("state") || h.includes("entidad")) obj.estado = val;
      else if (h.includes("nota") || h.includes("comment") || h.includes("observa")) obj.notas = val;
      else if (h.includes("web") || h.includes("url") || h.includes("sitio")) obj.website = val;
      else if (h.includes("estatus") || h.includes("status")) obj.estatus = val;
    });
    return obj;
  }).filter(e => e.nombre);
}

function limpiarCites(texto) {
  if (!texto) return texto;
  return texto.replace(/<cite[^>]*>|<\/cite>/g, "").trim();
}

async function analizarEmpresaIARapido(nombre) {
  const headers = { "Content-Type": "application/json", ...(getToken() ? { "Authorization": `Bearer ${getToken()}` } : {}) };
  const prompt = `Evalúa rápido si "${nombre}" tiene potencial FX para fintech de divisas USD/MXN.
Solo ejecuta B0 (riesgo legal), B2 (importaciones/exportaciones) y B3 si B2 no aclaró el perfil FX. Nada más.

Responde SOLO con JSON válido:
{
  "score": 55,
  "resumen": "1-2 oraciones ejecutivas",
  "perfil_fx": "outbound",
  "fx_nivel": "medio",
  "fx_probabilidad": 60,
  "estatus_sugerido": "tibio",
  "cargo_objetivo": "Director de Finanzas",
  "opener": "frase breve de apertura",
  "señales": {"operaciones_internacionales": 20, "volumen_estimado": 8, "sector_favorable": 15, "tamaño_empresa": 12},
  "indicios_positivos": ["indicio verificado"],
  "indicios_negativos": ["indicio negativo"],
  "sectores": ["sector"],
  "paises": ["México"],
  "recomendacion": "texto accionable breve",
  "fx_justificacion": "1 oración",
  "fx_volumen_estimado": null,
  "modo": "rapido",
  "riesgo_legal": false,
  "motivo_riesgo": null,
  "oportunidad_lemad": false,
  "lemad_justificacion": null
}
Si score<45 → estatus_sugerido="descartado". Perfil FX: inbound=cobra USD, outbound=paga USD, mixto=ambos.
Si riesgo_legal=true → score=0, estatus_sugerido="descartado", resumen debe describir el riesgo encontrado.`;

  const res = await fetch(`${BACKEND_URL}/api/analyze`, {
    method: "POST", headers,
    body: JSON.stringify({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 1000,
      system: `Analista B2B fintech divisas. Ejecuta búsquedas en orden:
B0 — Riesgo legal (SIEMPRE PRIMERO, UNA SOLA búsqueda): "[empresa] SAT 69-B OFAC fraude demanda sanciones"
Si encuentras que la empresa está en lista negra SAT 69-B, OFAC, sentencia de fraude o estafa confirmada: devuelve riesgo_legal=true y motivo_riesgo con el hallazgo. No hagas más búsquedas.
B2 — Operaciones FX: "[empresa] importaciones exportaciones clientes internacionales Mexico"
B3 — Ingresos divisas (condicional): solo si B2 no aclaró si la empresa cobra o paga en USD. Busca: "[empresa] ingresos USD exportacion clientes internacionales"
MÁXIMO 3 búsquedas en total. Nunca repitas queries similares — devuelven lo mismo y desperdician costo.
RUBRICA señales (respeta máximos): operaciones_internacionales 0-35, volumen_estimado 0-25, sector_favorable 0-20, tamaño_empresa 0-20. score = suma de señales.
LEMAD (sin búsquedas extra — solo interpreta hallazgos de B2/B3): si la empresa maneja USD DENTRO de México (cobra USD a clientes locales, factura en dólares a empresas mexicanas, opera cuentas USD en México, turismo/zona fronteriza/parques industriales con flujo USD doméstico, o necesita financiamiento en dólares) → oportunidad_lemad=true y lemad_justificacion en 1 oración (servicios: préstamos FX y cambio de divisas vía Lemad Capital). Si no hay indicios → false y null.
NO escribas explicaciones ni texto entre búsquedas. Tu ÚNICA salida de texto debe ser el JSON final.
Responde ÚNICAMENTE con JSON válido sin markdown.`,
      tools: [{ type: "web_search_20250305", name: "web_search" }],
      messages: [{ role: "user", content: prompt }],
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    const msg = data.error?.message || data.error || "";
    if (res.status === 429) throw new Error("⏳ Límite de API — espera 1 min");
    if (res.status === 402 || msg.toLowerCase().includes("credit")) throw new Error("💳 Saldo insuficiente en Anthropic");
    throw new Error(msg || `Error HTTP ${res.status}`);
  }
  const allTextR = (data.content||[]).filter(b=>b.type==="text").map(b=>b.text||"").join("\n");
  const rawText = allTextR.replace(/```json|```/g,"").trim();
  let match = rawText.match(/\{[\s\S]*\}/);
  if (!match) {
    console.warn("[Rapido] Sin JSON. stop_reason:", data.stop_reason, "| raw:", rawText.slice(-300));
    // Intentar reparar JSON truncado: tomar desde la primera llave y cerrar
    const inicio = rawText.indexOf("{");
    if (inicio >= 0) {
      let frag = rawText.slice(inicio).replace(/,\s*$/, "").replace(/"[^"]*$/, '""');
      const abre = (frag.match(/\{/g)||[]).length, cierra = (frag.match(/\}/g)||[]).length;
      frag += "}".repeat(Math.max(0, abre - cierra));
      match = [frag];
    }
  }
  if (!match) throw new Error("La IA no devolvió análisis — intenta de nuevo");
  let parsed;
  try { parsed = JSON.parse(match[0]); } catch {
    parsed = {
      score: 40, resumen: nombre, perfil_fx: "outbound", fx_nivel: "bajo",
      fx_probabilidad: 30, estatus_sugerido: "frio", cargo_objetivo: "Director de Finanzas",
      opener: "", señales: { operaciones_internacionales: 10, volumen_estimado: 5, sector_favorable: 10, tamaño_empresa: 8 },
      indicios_positivos: [], indicios_negativos: [], sectores: [], paises: ["México"],
      recomendacion: "Investigar más", fx_justificacion: "", fx_volumen_estimado: null, modo: "rapido"
    };
  }
  parsed.modo = "rapido";
  if (parsed.riesgo_legal) { parsed.score = 0; parsed.estatus_sugerido = "descartado"; }
  if (parsed.resumen) parsed.resumen = limpiarCites(parsed.resumen);
  if (parsed.opener) parsed.opener = limpiarCites(parsed.opener);
  if (parsed.lemad_justificacion) parsed.lemad_justificacion = limpiarCites(parsed.lemad_justificacion);
  if (parsed.indicios_positivos) parsed.indicios_positivos = parsed.indicios_positivos.map(limpiarCites);
  if (parsed.indicios_negativos) parsed.indicios_negativos = parsed.indicios_negativos.map(limpiarCites);
  return parsed;
}

async function analizarEmpresaIA(nombre) {
  const prompt = `Evalúa si "${nombre}" es buen prospecto B2B para fintech de divisas USD/MXN.

Responde SOLO con este JSON válido (sin markdown, sin texto extra, reemplaza los valores de ejemplo):
{
  "score": 75,
  "resumen": "texto ejecutivo 2-3 oraciones",
  "señales": {"operaciones_internacionales": 20, "volumen_estimado": 15, "sector_favorable": 15, "tamaño_empresa": 10},
  "indicios_positivos": ["indicio 1", "indicio 2"],
  "indicios_negativos": ["indicio negativo 1"],
  "sectores": ["sector"],
  "paises": ["país"],
  "recomendacion": "Calificar como prospecto",
  "estatus_sugerido": "caliente",
  "cargo_objetivo": "Director de Finanzas",
  "opener": "frase de apertura para el área financiera",
  "perfil_fx": "outbound",
  "fx_nivel": "medio",
  "fx_probabilidad": 70,
  "fx_justificacion": "justificación del perfil FX en 1-2 oraciones",
  "fx_volumen_estimado": null,
  "riesgo_legal": false,
  "motivo_riesgo": null,
  "señal_crecimiento": false,
  "oportunidad_lemad": false,
  "lemad_justificacion": null,
  "expone_commodities": false,
  "commodities_detalle": null
}

Si riesgo_legal=true → score=0, estatus_sugerido="descartado", resumen debe describir el riesgo encontrado con fuente. No incluyas datos FX.
Si señal_crecimiento=true → agregar señal positiva en indicios_positivos.
cargo_objetivo: si B5 encontró nombre real del responsable financiero, úsalo (ej: "Lic. Martínez, CFO"). Si no, usa el cargo genérico más apropiado.

PERFIL FX — clasifica por FUENTE DE INGRESOS, no solo por pagos:
- inbound: cobra en USD (exporta, clientes internacionales, contratos USD, maquiladora, ingeniería EPC)
- outbound: solo paga en USD (importa insumos/maquinaria), ingresos 100% en MXN
- mixto: tiene AMBOS flujos significativos
- fx_nivel: alto si volumen mayor a 1M USD/mes, medio si 200K-1M, bajo si menos de 200K
- CRÍTICO: exportadora/maquiladora/ingeniería con clientes internacionales = inbound aunque también importe

REGLA ABSOLUTA DE VOLUMEN:
- fx_volumen_estimado: SOLO llenar si encontraste una cifra EXPLÍCITA y VERIFICABLE en web (reporte anual, nota de prensa, declaración oficial). Si no hay cifra verificable, devuelve null. NUNCA estimes ni inferyas montos por sector, tamaño o empleados.
- indicios_positivos: NUNCA incluyas montos de importación, volúmenes de compra ni cifras de operación que no hayas encontrado literalmente en una fuente verificable. Si el volumen no está verificado, descríbelo cualitativamente ("importa materias primas plásticas en USD") sin cifras.`;

  const res = await fetch(`${BACKEND_URL}/api/analyze`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(getToken() ? { "Authorization": `Bearer ${getToken()}` } : {}) },
    body: JSON.stringify({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 1200,
      system: `Analista B2B fintech mexicana de divisas (Xending Global Payments). Ejecuta estas búsquedas en orden:

B0 — Riesgo legal (SIEMPRE PRIMERO, obligatoria, UNA SOLA búsqueda): "[empresa] SAT 69-B OFAC fraude demanda sanciones"
Si encuentras evidencia de: lista negra SAT artículo 69-B, sanciones OFAC, sentencia judicial por fraude o estafa, empresa en quiebra/liquidación forzada: devuelve riesgo_legal=true y motivo_riesgo describiendo el hallazgo con fuente. Detén el análisis y no ejecutes más búsquedas.
Si no hay hallazgos de riesgo → riesgo_legal=false, continúa con B2.

B2 — Operaciones FX (obligatoria): "[empresa] importaciones exportaciones clientes internacionales México"
Extrae: volumen, países, IMMEX, si cobra en USD, si exporta.

B3 — Ingresos divisas (condicional): solo si B2 no aclaró el perfil FX.
Busca: "[empresa] ingresos USD exportación clientes internacionales"

B4 — Veritrade (condicional): solo si B2/B3 no encontraron volumen verificable.
Busca (UNA SOLA búsqueda): "[empresa] veritrade importaciones exportaciones México"
Si encuentras datos de volumen, países o frecuencia úsalos en fx_volumen_estimado. Si no hay datos, deja null.

B5+B6 — Decisor y crecimiento (condicional, UNA SOLA búsqueda): solo si score preliminar ≥60.
Busca: "[empresa] CFO director finanzas expansión inversión"
De los resultados extrae AMBOS: (a) nombre real del responsable financiero si aparece públicamente → cargo_objetivo (ej: "Lic. Martínez, CFO"); (b) señal_crecimiento=true si hay expansión, nueva planta o inversión reciente verificable.

LEMAD (sin búsquedas extra — solo interpreta hallazgos de B2/B3): si la empresa maneja USD DENTRO de México (cobra USD a clientes locales, factura en dólares a empresas mexicanas, opera cuentas USD en México, turismo/zona fronteriza/parques industriales con flujo USD doméstico, o necesita financiamiento en dólares) → oportunidad_lemad=true y lemad_justificacion en 1 oración (servicios: préstamos FX y cambio de divisas vía Lemad Capital, lemadcapital.com). Si no hay indicios → false y null.

COMMODITIES (sin búsquedas extra — solo interpreta hallazgos de B2/B3): si la empresa compra o vende materias primas con precio internacional dolarizado (granos, oleaginosas, café, azúcar, metales, acero, aluminio, cobre, energéticos, petroquímicos, resinas plásticas, pulpa/papel, químicos base) → expone_commodities=true y commodities_detalle con los commodities detectados en 1 oración. Esta doble exposición (precio internacional + tipo de cambio) la hace candidata fuerte a cobertura FX. Si no aplica → false y null.

MÁXIMO 5 búsquedas en total. Nunca repitas queries similares — devuelven lo mismo y desperdician costo.
RUBRICA señales (respeta máximos): operaciones_internacionales 0-35, volumen_estimado 0-25, sector_favorable 0-20, tamaño_empresa 0-20. score = suma de señales.

NO escribas explicaciones ni texto entre búsquedas. Tu ÚNICA salida de texto debe ser el JSON final.
Responde ÚNICAMENTE con JSON válido sin markdown.`,
      tools: [{ type: "web_search_20250305", name: "web_search" }],
      messages: [{ role: "user", content: prompt }],
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    const status = res.status;
    const msg = data.error?.message || data.error || "";
    if (status === 429) throw new Error("⏳ Límite de API alcanzado — espera 1 min e intenta de nuevo");
    if (status === 402 || msg.toLowerCase().includes("credit")) throw new Error("💳 Saldo insuficiente en Anthropic — recarga créditos en console.anthropic.com");
    if (status === 401) throw new Error("🔑 API key inválida — verifica en Railway");
    if (status === 529 || status >= 500) throw new Error("🔧 Error del servidor Anthropic — intenta de nuevo en unos minutos");
    throw new Error(msg || `Error HTTP ${status}`);
  }
  // Concatenar todos los bloques de texto para encontrar el JSON aunque esté en bloque intermedio
  const allTextC = (data.content||[]).filter(b=>b.type==="text").map(b=>b.text||"").join("\n");
  const rawText = allTextC.replace(/```json|```/g,"").trim();
  let match = rawText.match(/\{[\s\S]*\}/);
  if (!match) {
    console.warn("[Completo] Sin JSON. stop_reason:", data.stop_reason, "| raw:", rawText.slice(-300));
    // Intentar reparar JSON truncado
    const inicio = rawText.indexOf("{");
    if (inicio >= 0) {
      let frag = rawText.slice(inicio).replace(/,\s*$/, "").replace(/"[^"]*$/, '""');
      const abre = (frag.match(/\{/g)||[]).length, cierra = (frag.match(/\}/g)||[]).length;
      frag += "}".repeat(Math.max(0, abre - cierra));
      match = [frag];
    }
  }
  if (!match) {
    return {
      score: 40, resumen: nombre, perfil_fx: "outbound", fx_nivel: "bajo",
      fx_probabilidad: 30, estatus_sugerido: "frio", cargo_objetivo: "Director de Finanzas",
      opener: "", recomendacion: "Investigar más", fx_justificacion: "", fx_volumen_estimado: null,
      señales: { operaciones_internacionales: 10, volumen_estimado: 5, sector_favorable: 10, tamaño_empresa: 8 },
      indicios_positivos: [], indicios_negativos: [], sectores: [], paises: ["México"],
      riesgo_legal: false, motivo_riesgo: null, señal_crecimiento: false, oportunidad_lemad: false, lemad_justificacion: null, expone_commodities: false, commodities_detalle: null
    };
  }
  // Limpiar caracteres que rompen JSON: saltos de línea dentro de strings, comillas no escapadas
  let jsonStr = match[0]
    .replace(/([^\\])"([^":\n,{}\[\]]*)\n([^"]*)"(?=\s*[,}])/g, '$1"$2 $3"')
    .replace(/\r/g, " ")
    .replace(/\t/g, " ");
  let parsed;
  try {
    parsed = JSON.parse(jsonStr);
  } catch(parseErr) {
    // Segundo intento: extraer campo por campo con regex si el JSON está malformado
    const extract = (key, def) => {
      const m = rawText.match(new RegExp('"' + key + '"\\s*:\\s*"([^"]*)"'));
      return m ? m[1] : def;
    };
    const extractNum = (key, def) => {
      const m = rawText.match(new RegExp('"' + key + '"\\s*:\\s*(\\d+)'));
      return m ? parseInt(m[1]) : def;
    };
    const extractArr = (key) => {
      const m = rawText.match(new RegExp('"' + key + '"\\s*:\\s*\\[([^\\]]*)\\]'));
      if (!m) return [];
      return m[1].split('","').map(s => s.replace(/^"|"$/g,'').trim()).filter(Boolean);
    };
    parsed = {
      score: extractNum('score', 50),
      resumen: extract('resumen', ''),
      señales: { operaciones_internacionales: extractNum('operaciones_internacionales', 10), volumen_estimado: extractNum('volumen_estimado', 10), sector_favorable: extractNum('sector_favorable', 10), tamaño_empresa: extractNum('tamaño_empresa', 10) },
      indicios_positivos: extractArr('indicios_positivos'),
      indicios_negativos: extractArr('indicios_negativos'),
      sectores: extractArr('sectores'),
      paises: extractArr('paises'),
      recomendacion: extract('recomendacion', 'Investigar más'),
      estatus_sugerido: extract('estatus_sugerido', 'frio'),
      cargo_objetivo: extract('cargo_objetivo', 'Director de Finanzas'),
      opener: extract('opener', ''),
      website: extract('website', null),
      perfil_fx: extract('perfil_fx', 'outbound'),
      fx_nivel: extract('fx_nivel', 'bajo'),
      fx_probabilidad: extractNum('fx_probabilidad', 30),
      fx_justificacion: extract('fx_justificacion', ''),
      fx_volumen_estimado: extract('fx_volumen_estimado', ''),
    };
  }
  if (parsed.indicios_positivos) parsed.indicios_positivos = parsed.indicios_positivos.map(limpiarCites);
  if (parsed.indicios_negativos) parsed.indicios_negativos = parsed.indicios_negativos.map(limpiarCites);
  if (parsed.resumen) parsed.resumen = limpiarCites(parsed.resumen);
  if (parsed.opener) parsed.opener = limpiarCites(parsed.opener);
  if (parsed.lemad_justificacion) parsed.lemad_justificacion = limpiarCites(parsed.lemad_justificacion);
  if (parsed.commodities_detalle) parsed.commodities_detalle = limpiarCites(parsed.commodities_detalle);
  // Agregar badge señal_crecimiento si viene true
  if (parsed.señal_crecimiento && parsed.indicios_positivos && !parsed.indicios_positivos.some(i => i.includes("Crecimiento"))) {
    parsed.indicios_positivos.unshift("📈 Señal de crecimiento reciente verificada");
  }
  return parsed;
}

// ─────────────────────────────────────────────
// SMALL COMPONENTS
// ─────────────────────────────────────────────
function EstatusBadge({ estatus }) {
  const c = ESTATUS_CFG[estatus] || ESTATUS_CFG.frio;
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium border"
      style={{ background: c.bg, borderColor: c.border, color: c.text }}>
      {c.emoji} {c.label}
    </span>
  );
}

function ScorePill({ score }) {
  if (score === null || score === undefined) return <span className="text-xs text-gray-400">—</span>;
  const l = SCORE_LEVEL(score);
  return (
    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-xs font-bold border"
      style={{ background: l.color + "18", borderColor: l.color + "40", color: l.color, fontSize:"10px" }}>
      {l.emoji} {score}
    </span>
  );
}

function ClasificacionBadge({ empresa, showDesc }) {
  const c = CLASIFICACION_ABC(empresa);
  return (
    <>
      {empresa.analisis?.riesgo_legal && (
        <span title="Riesgo legal detectado" className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-bold border" style={{background:"rgba(239,68,68,0.15)",borderColor:"rgba(239,68,68,0.4)",color:"#f87171"}}>
          🚨 Riesgo
        </span>
      )}
      {c && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-bold border"
          style={{ background: c.bg, borderColor: c.border, color: c.color }}
          title={showDesc ? undefined : `${c.desc} · ${c.facturacion}`}>
          {c.emoji} {c.label}
          {showDesc && <span className="font-normal opacity-80 ml-0.5">· {c.facturacion}</span>}
        </span>
      )}
    </>
  );
}

function LinkBtns({ nombre }) {
  const enc = encodeURIComponent(nombre);
  return (
    <div className="flex gap-1.5">
      <a href={`https://www.google.com/search?q=${enc}+veritrade`} target="_blank" rel="noreferrer"
        className="px-2 py-1 text-xs rounded-lg border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-white transition-all">VT</a>
      <a href={`https://www.linkedin.com/sales/search/people?keywords=${enc}`} target="_blank" rel="noreferrer"
        className="px-2 py-1 text-xs rounded-lg border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-white transition-all">LI</a>
    </div>
  );
}

function StatCard({ icon, label, value, sub }) {
  return (
    <div className="rounded-2xl border border-white/5 p-5 flex flex-col gap-2 hover:border-zinc-700/60 transition-colors" style={{background:"#1e2433"}}>
      <div className="text-xl">{icon}</div>
      <div className="text-3xl font-black text-white tracking-tight">{value}</div>
      <div className="text-xs text-zinc-400 font-medium">{label}</div>
      {sub && <div className="text-xs text-gray-300">{sub}</div>}
    </div>
  );
}

// ─────────────────────────────────────────────
// MODAL EMPRESA
// ─────────────────────────────────────────────
const TIPO_INTERACCION = [
  { key: "llamada",      emoji: "📞", label: "Llamada" },
  { key: "whatsapp",     emoji: "💬", label: "WhatsApp" },
  { key: "email",        emoji: "📧", label: "Email" },
  { key: "reunion",      emoji: "🤝", label: "Reunión" },
  { key: "nota",         emoji: "📝", label: "Nota" },
  { key: "recordatorio", emoji: "⏰", label: "Recordatorio" },
];

const ETAPAS = [
  { key: "sin_contactar", label: "Sin contactar",    color: "#888780", bg: "rgba(136,135,128,0.1)", border: "rgba(136,135,128,0.3)" },
  { key: "contactado",    label: "Contactado",        color: "#378ADD", bg: "rgba(55,138,221,0.1)",  border: "rgba(55,138,221,0.3)" },
  { key: "propuesta",     label: "Propuesta enviada", color: "#7F77DD", bg: "rgba(127,119,221,0.1)", border: "rgba(127,119,221,0.3)" },
  { key: "negociando",    label: "Negociando",        color: "#1D9E75", bg: "rgba(29,158,117,0.1)",  border: "rgba(29,158,117,0.3)" },
  { key: "cerrado",       label: "Cerrado",           color: "#639922", bg: "rgba(99,153,34,0.1)",   border: "rgba(99,153,34,0.3)" },
  { key: "perdido",       label: "Perdido",           color: "#E24B4A", bg: "rgba(226,75,74,0.1)",   border: "rgba(226,75,74,0.3)" },
];

function ModalEmpresa({ empresa, onClose, onSave, defaultTab }) {
  const [f, setF] = useState(empresa || { nombre:"", telefono:"", correo:"", contacto:"", sector:"Manufactura", estatus:"frio", veritrade:false, notas:"", fecha:"", hora:"09:00", score:null });
  const set = (k,v) => setF(p => ({...p,[k]:v}));
  const [tab, setTab] = useState(defaultTab || (empresa ? "historial" : "datos"));
  const [cambios, setCambios] = useState([]);
  const [loadingCambios, setLoadingCambios] = useState(false);
  const [interacciones, setInteracciones] = useState([]);
  const [loadingInter, setLoadingInter] = useState(false);
  const [nuevaTipo, setNuevaTipo] = useState("llamada");
  const [nuevaNota, setNuevaNota] = useState("");
  const [nuevaFecha, setNuevaFecha] = useState("");
  const [nuevaHora, setNuevaHora] = useState("09:00");
  const [guardandoInter, setGuardandoInter] = useState(false);
  const [editandoId, setEditandoId] = useState(null);
  const [editTexto, setEditTexto] = useState("");
  const [editFecha, setEditFecha] = useState("");
  const [editHora, setEditHora] = useState("09:00");
  const esRecordatorio = nuevaTipo === "recordatorio";
  const hoy = new Date().toISOString().split("T")[0];

  useEffect(() => {
    if (empresa?.id) {
      setLoadingInter(true);
      apiFetch(`/api/interacciones/${empresa.id}`)
        .then(data => { setInteracciones(Array.isArray(data) ? data : []); setLoadingInter(false); })
        .catch(() => setLoadingInter(false));
      // Cargar historial de cambios
      setLoadingCambios(true);
      apiFetch(`/api/cambios-empresa/${empresa.id}`)
        .then(data => { 
          console.log('cambios recibidos:', data);
          setCambios(Array.isArray(data) ? data : []); 
          setLoadingCambios(false); 
        })
        .catch(e => { console.warn('error cambios:', e); setLoadingCambios(false); });
    }
  }, [empresa?.id]);

  const agregarInteraccion = async () => {
    if (!nuevaNota.trim() || !empresa?.id) return;
    if (esRecordatorio && !nuevaFecha) { alert("Selecciona una fecha para el recordatorio"); return; }
    setGuardandoInter(true);
    try {
      const fechaProg = esRecordatorio && nuevaFecha ? (() => {
        const [y,m,d] = nuevaFecha.split("-").map(Number);
        const [hh,mm] = nuevaHora.split(":").map(Number);
        return new Date(y, m-1, d, hh, mm, 0).toISOString();
      })() : null;
      const body = { empresa_id: empresa.id, tipo: nuevaTipo, nota: nuevaNota.trim(), es_recordatorio: esRecordatorio, completado: false, ...(fechaProg ? { fecha_programada: fechaProg } : {}) };
      const data = await apiFetch("/api/interacciones", { method: "POST", body });
      const nueva = Array.isArray(data) ? data[0] : data;
      if (nueva?.id) setInteracciones(p => [nueva, ...p]);
      setNuevaNota(""); setNuevaFecha(""); setNuevaHora("09:00");
      // Notificar a PendientesHoy si fue un recordatorio
      if (esRecordatorio) window.dispatchEvent(new CustomEvent("agata:recordatorio_creado"));
    } catch(e) { console.warn(e); }
    setGuardandoInter(false);
  };

  const eliminarInteraccion = async (id) => {
    if (!confirm("¿Eliminar esta interacción?")) return;
    await apiFetch(`/api/interacciones/${id}`, { method: "DELETE" });
    setInteracciones(p => p.filter(i => i.id !== id));
  };

  const guardarEdicion = async (id) => {
    if (!editTexto.trim()) return;
    const body = { nota: editTexto.trim() };
    if (editFecha) {
      const [y,m,d] = editFecha.split("-").map(Number);
      const [hh,mm] = editHora.split(":").map(Number);
      body.fecha_programada = new Date(y, m-1, d, hh, mm, 0).toISOString();
    }
    await apiFetch(`/api/interacciones/${id}`, { method: "PUT", body });
    setInteracciones(p => p.map(i => i.id === id ? {...i, nota: editTexto.trim(), ...(body.fecha_programada ? { fecha_programada: body.fecha_programada } : {})} : i));
    setEditandoId(null); setEditTexto(""); setEditFecha(""); setEditHora("09:00");
  };

  const toggleCompletado = async (inter) => {
    const nuevo = !inter.completado;
    await apiFetch(`/api/interacciones/${inter.id}`, { method: "PUT", body: { completado: nuevo } });
    setInteracciones(p => p.map(i => i.id === inter.id ? {...i, completado: nuevo} : i));
  };

  const fmtFecha = (iso) => {
    if (!iso) return "";
    return new Date(iso).toLocaleString("es-MX", { day:"2-digit", month:"short", year:"numeric", hour:"2-digit", minute:"2-digit", hour12:true });
  };
  const esFuturo = (iso) => iso && new Date(iso) > new Date();

  const agendarOutlook = () => {
    if (!f.fecha) { alert("Selecciona una fecha primero"); return; }
    const hora = f.hora || "09:00";
    const [hh, mm] = hora.split(":").map(Number);
    const startDt = new Date(f.fecha + "T" + hora + ":00");
    const endDt = new Date(startDt.getTime() + 60 * 60 * 1000); // +1 hora
    const fmt = d => d.toISOString().replace(/[-:]/g,"").split(".")[0];
    const asunto = encodeURIComponent(`Seguimiento: ${f.nombre}`);
    const cuerpo = encodeURIComponent(
      `Empresa: ${f.nombre}
Contacto: ${f.contacto || "—"}
Teléfono: ${f.telefono || "—"}
Notas: ${f.notas || "—"}

Xending Global Payments`
    );
    const url = `https://outlook.office.com/calendar/deeplink/compose?subject=${asunto}&body=${cuerpo}&startdt=${fmt(startDt)}&enddt=${fmt(endDt)}&path=/calendar/action/compose`;
    window.open(url, "_blank");
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4" onClick={onClose}>
      <div className="w-full max-w-lg bg-zinc-900 border border-zinc-700/60 rounded-2xl shadow-2xl shadow-black/60 overflow-hidden" onClick={e=>e.stopPropagation()}>
        <div className="px-6 py-4 border-b border-zinc-800 flex items-center justify-between">
          <h2 className="text-white font-bold">{empresa ? "Editar empresa" : "Nueva empresa"}</h2>
          <button onClick={onClose} className="text-zinc-500 hover:text-white text-2xl leading-none">×</button>
        </div>
        {empresa && (
          <div className="flex border-b border-white/5">
            {[["datos","📋 Datos"],["historial","🕐 Historial"]].map(([k,lb])=>(
              <button key={k} onClick={()=>setTab(k)}
                className={`flex-1 py-2.5 text-sm font-medium transition-colors ${tab===k ? "text-teal-400 border-b-2 border-orange-500" : "text-zinc-500 hover:text-gray-300"}`}>
                {lb}
              </button>
            ))}
          </div>
        )}
        {tab === "datos" && <div className="px-6 py-5 space-y-3 max-h-[65vh] overflow-y-auto">
          {[["Nombre / Razón social *","nombre","text"],["Teléfono","telefono","text"],["Correo","correo","email"],["Contacto","contacto","text"]].map(([lb,k,t])=>(
            <div key={k}>
              <label className="text-xs text-gray-300 block mb-1">{lb}</label>
              <input type={t} value={f[k]||""} onChange={e=>set(k,e.target.value)}
                className="w-full border border-white/10 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-teal-500" style={{background:"#1e2433"}}/>
            </div>
          ))}

          {/* Fecha + Hora + Botón Outlook */}
          <div>
            <label className="text-xs text-gray-300 block mb-1">Fecha y hora de seguimiento</label>
            <div className="flex gap-2">
              <input type="date" value={f.fecha||""} onChange={e=>set("fecha",e.target.value)}
                className="flex-1 border border-white/10 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-teal-500" style={{background:"#1e2433"}}/>
              <input type="time" value={f.hora||"09:00"} onChange={e=>set("hora",e.target.value)}
                className="w-28 border border-white/10 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-teal-500" style={{background:"#1e2433"}}/>
              <button onClick={agendarOutlook} title="Agendar en Outlook"
                className="px-3 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-xl transition-all whitespace-nowrap">
                📅 Outlook
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-gray-300 block mb-1">Sector</label>
              <select value={f.sector} onChange={e=>set("sector",e.target.value)} className="w-full border border-white/10 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-teal-500" style={{background:"#1e2433"}}>
                {SECTORES.map(s=><option key={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs text-gray-300 block mb-1">Estado</label>
              <input type="text" value={f.estado||""} onChange={e=>set("estado",e.target.value)}
                placeholder="Ej: Jalisco"
                className="w-full border border-white/10 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-teal-500" style={{background:"#1e2433"}}/>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-gray-300 block mb-1">Estatus</label>
              <select value={f.estatus} onChange={e=>set("estatus",e.target.value)} className="w-full border border-white/10 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-teal-500" style={{background:"#1e2433"}}>
                {Object.entries(ESTATUS_CFG).map(([k,v])=><option key={k} value={k}>{v.emoji} {v.label}</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs text-gray-300 block mb-1">Ciudad / Municipio</label>
              <input type="text" value={f.ciudad||""} onChange={e=>set("ciudad",e.target.value)}
                placeholder="Ej: Guadalajara"
                className="w-full border border-white/10 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-teal-500" style={{background:"#1e2433"}}/>
            </div>
          </div>
          <div>
            <label className="text-xs text-gray-300 block mb-1">Notas</label>
            <textarea value={f.notas||""} onChange={e=>set("notas",e.target.value)} rows={3} className="w-full border border-white/10 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-teal-500 resize-none" style={{background:"#1e2433"}}/>
          </div>
          <div>
            <label className="text-xs text-gray-300 block mb-1">🌐 Sitio web</label>
            <div className="flex gap-2">
              <input type="url" value={f.website||""} onChange={e=>set("website",e.target.value)}
                placeholder="https://www.empresa.com"
                className="flex-1 border border-white/10 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-teal-500" style={{background:"#1e2433"}}/>
              {f.website && (
                <a href={f.website} target="_blank" rel="noreferrer"
                  className="px-3 py-2 bg-teal-500/20 border border-teal-500/40 text-teal-400 hover:bg-teal-500/30 rounded-xl text-xs font-medium transition-all whitespace-nowrap">
                  Abrir ↗
                </a>
              )}
            </div>
          </div>
          <label className="flex items-center gap-3 cursor-pointer">
            <div onClick={()=>set("veritrade",!f.veritrade)} className={`w-10 h-5 rounded-full relative transition-colors ${f.veritrade?"bg-teal-500":"bg-zinc-700"}`}>
              <div className={`absolute top-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${f.veritrade?"translate-x-5":"translate-x-0.5"}`}/>
            </div>
            <span className="text-sm text-gray-300">Verificado en Veritrade</span>
          </label>
        </div>}
        {tab === "datos" && (
          <div className="px-6 py-4 border-t border-zinc-800 flex justify-end gap-3">
            <button onClick={onClose} className="px-4 py-2 text-sm text-zinc-400 hover:text-white">Cancelar</button>
            <button onClick={()=>{ if(f.nombre?.trim()) onSave(f); }} className="px-5 py-2 text-sm bg-teal-500 hover:bg-orange-500 text-black font-bold rounded-xl">Guardar</button>
          </div>
        )}
        {tab === "historial" && (
          <div className="flex flex-col max-h-[70vh]">
            <div className="px-6 py-4 border-b border-zinc-800 space-y-3">
              <div className="flex gap-2 flex-wrap">
                {TIPO_INTERACCION.map(t=>(
                  <button key={t.key} onClick={()=>setNuevaTipo(t.key)}
                    className={`px-3 py-1.5 text-xs rounded-xl border transition-all ${nuevaTipo===t.key ? "bg-orange-500 border-orange-500 text-black font-bold" : "bg-teal-500/15 border-teal-500/40 text-teal-400 hover:bg-teal-500/25"}`}>
                    {t.emoji} {t.label}
                  </button>
                ))}
              </div>
              {esRecordatorio && (
                <div className="flex gap-2">
                  <input type="date" value={nuevaFecha} min={hoy} onChange={e=>setNuevaFecha(e.target.value)}
                    className="flex-1 bg-zinc-800 border border-teal-500/40 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-teal-500"/>
                  <input type="time" value={nuevaHora} onChange={e=>setNuevaHora(e.target.value)}
                    className="w-28 bg-zinc-800 border border-teal-500/40 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-teal-500"/>
                </div>
              )}
              <div className="flex gap-2">
                <input value={nuevaNota} onChange={e=>setNuevaNota(e.target.value)}
                  onKeyDown={e=>e.key==="Enter"&&!e.shiftKey&&agregarInteraccion()}
                  placeholder={esRecordatorio ? "Descripción del recordatorio..." : "Escribe una nota... (Enter para guardar)"}
                  className="flex-1 border border-white/10 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-teal-500" style={{background:"#1e2433"}}/>
                <button onClick={agregarInteraccion} disabled={guardandoInter||!nuevaNota.trim()}
                  className="px-4 py-2 bg-teal-500 hover:bg-orange-500 disabled:opacity-40 text-black text-sm font-bold rounded-xl transition-all">
                  {guardandoInter ? "..." : "+"}
                </button>
              </div>
            </div>
            <div className="overflow-y-auto flex-1 px-6 py-4 space-y-3">
              {loadingInter ? (
                <div className="text-center text-zinc-600 py-8 text-sm">Cargando historial...</div>
              ) : interacciones.length === 0 ? (
                <div className="text-center text-zinc-700 py-8 text-sm">Sin interacciones registradas.<br/>Agrega la primera arriba.</div>
              ) : interacciones.map(inter=>{
                const t = TIPO_INTERACCION.find(x=>x.key===inter.tipo)||TIPO_INTERACCION[4];
                const futuro = inter.es_recordatorio && inter.fecha_programada && esFuturo(inter.fecha_programada);
                const vencido = inter.es_recordatorio && !inter.completado && !futuro && inter.fecha_programada;
                return (
                  <div key={inter.id} className={`flex gap-3 group rounded-xl p-2 -mx-2 transition-colors ${futuro?"bg-teal-500/5 border border-teal-500/20":vencido?"bg-red-500/5 border border-red-500/20":""}`}>
                    <div className="text-lg mt-0.5 shrink-0">{t.emoji}</div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-0.5 flex-wrap">
                        <span className={`text-xs font-medium ${vencido?"text-red-400":"text-teal-400"}`}>{t.label}</span>
                        {inter.es_recordatorio && inter.fecha_programada && (
                          <span className={`text-xs px-2 py-0.5 rounded-full ${futuro?"bg-teal-500/20 text-teal-300":vencido?"bg-red-500/20 text-red-300":"bg-zinc-700 text-zinc-400 line-through"}`}>
                            {futuro?"⏰ ":vencido?"⚠️ ":""}{fmtFecha(inter.fecha_programada)}
                          </span>
                        )}
                        {!inter.es_recordatorio && <span className="text-xs text-gray-300">{fmtFecha(inter.fecha)}</span>}
                      </div>
                      {editandoId === inter.id ? (
                        <div className="space-y-1.5 mt-1">
                          {inter.es_recordatorio && (
                            <div className="flex gap-2">
                              <input type="date" value={editFecha} onChange={e=>setEditFecha(e.target.value)}
                                className="flex-1 bg-zinc-700 border border-teal-500/60 rounded-lg px-2 py-1 text-white text-xs focus:outline-none focus:border-teal-500"/>
                              <input type="time" value={editHora} onChange={e=>setEditHora(e.target.value)}
                                className="w-24 bg-zinc-700 border border-teal-500/60 rounded-lg px-2 py-1 text-white text-xs focus:outline-none focus:border-teal-500"/>
                            </div>
                          )}
                          <div className="flex gap-2">
                            <input value={editTexto} onChange={e=>setEditTexto(e.target.value)}
                              onKeyDown={e=>e.key==="Enter"&&guardarEdicion(inter.id)}
                              className="flex-1 bg-zinc-700 border border-teal-500 rounded-lg px-2 py-1 text-white text-sm focus:outline-none" autoFocus/>
                            <button onClick={()=>guardarEdicion(inter.id)} className="text-xs text-teal-400 hover:text-teal-300 font-medium">✓</button>
                            <button onClick={()=>{setEditandoId(null);setEditTexto("");setEditFecha("");setEditHora("09:00");}} className="text-xs text-gray-300 hover:text-white">✕</button>
                          </div>
                        </div>
                      ) : (
                        <p className={`text-sm leading-relaxed ${inter.completado?"line-through text-gray-600":"text-gray-300"}`}
                          onDoubleClick={()=>{
                            setEditandoId(inter.id);
                            setEditTexto(inter.nota);
                            if (inter.es_recordatorio && inter.fecha_programada) {
                              const fd = new Date(inter.fecha_programada);
                              setEditFecha(`${fd.getFullYear()}-${String(fd.getMonth()+1).padStart(2,"0")}-${String(fd.getDate()).padStart(2,"0")}`);
                              setEditHora(`${String(fd.getHours()).padStart(2,"0")}:${String(fd.getMinutes()).padStart(2,"0")}`);
                            } else { setEditFecha(""); setEditHora("09:00"); }
                          }}>
                          {inter.nota}
                        </p>
                      )}
                      {editandoId !== inter.id && <p className="text-xs text-gray-400 mt-0.5">Doble clic para editar</p>}
                    </div>
                    <div className="flex flex-col gap-1 items-end shrink-0">
                      {inter.es_recordatorio && (
                        <button onClick={()=>toggleCompletado(inter)}
                          className={`text-xs px-2 py-0.5 rounded-lg transition-all ${inter.completado?"bg-green-500/20 text-green-400":"bg-zinc-700 text-zinc-500 hover:text-green-400"}`}>
                          {inter.completado?"✅":"○"}
                        </button>
                      )}
                      <button onClick={()=>eliminarInteraccion(inter.id)}
                        className="opacity-0 group-hover:opacity-100 text-zinc-700 hover:text-red-400 text-lg leading-none transition-all">×</button>
                    </div>
                  </div>
                );
              })}
            </div>
            {/* Historial de cambios */}
            {cambios.length > 0 && (
              <div className="px-6 py-3 border-t border-white/5">
                <div className="text-xs text-gray-300 uppercase tracking-wider mb-2">📋 Cambios registrados</div>
                <div className="space-y-1.5 max-h-32 overflow-y-auto">
                  {cambios.map((c, i) => {
                    const LABELS = { estatus: 'Estatus', etapa: 'Etapa', score: 'Score IA' };
                    const fmtFecha = iso => new Date(iso).toLocaleDateString('es-MX', { day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit', hour12:true });
                    return (
                      <div key={i} className="flex items-center gap-2 text-xs">
                        <span className="text-zinc-600 shrink-0">{fmtFecha(c.fecha)}</span>
                        <span className="text-gray-500">{LABELS[c.campo] || c.campo}:</span>
                        {c.valor_anterior && <span className="text-zinc-600 line-through">{c.valor_anterior}</span>}
                        {c.valor_anterior && <span className="text-gray-600">→</span>}
                        <span className="text-teal-400 font-medium">{c.valor_nuevo}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            <div className="px-6 py-3 border-t border-zinc-800 flex items-center justify-between">
              <button onClick={()=>setTab("datos")} className="px-3 py-1.5 text-xs text-gray-300 hover:text-teal-400 transition-colors">📋 Ver datos</button>
              <button onClick={onClose} className="px-4 py-2 text-sm text-zinc-400 hover:text-white">Cerrar</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────
// MODAL DETALLE ANÁLISIS IA
// ─────────────────────────────────────────────
function ModalAnalisis({ empresa, resultado, onClose, onGuardar }) {
  const l = SCORE_LEVEL(resultado.score);
  const r = resultado;
  const circ = 2*Math.PI*48;
  const dash = (Math.min(100,r.score)/100)*circ;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4" onClick={onClose}>
      <div className="w-full max-w-2xl bg-zinc-900 border border-zinc-700 rounded-2xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col" onClick={e=>e.stopPropagation()}>
        <div className="px-6 py-4 border-b border-zinc-800 flex items-center justify-between">
          <div>
            <div className="text-xs text-gray-300 uppercase tracking-widest mb-0.5">Análisis IA</div>
            <h2 className="text-white font-bold text-lg leading-tight">{empresa}</h2>
          </div>
          <button onClick={onClose} className="text-zinc-500 hover:text-white text-2xl leading-none">×</button>
        </div>
        <div className="overflow-y-auto flex-1">
          {/* Banner riesgo legal */}
          {r.riesgo_legal && (
            <div className="mx-6 mt-4 mb-0 px-4 py-3 rounded-xl border flex items-start gap-3" style={{background:"rgba(239,68,68,0.1)",borderColor:"rgba(239,68,68,0.4)"}}>
              <span className="text-xl shrink-0">🚨</span>
              <div>
                <div className="text-red-400 font-bold text-sm mb-0.5">Alerta de riesgo legal</div>
                <div className="text-red-300 text-xs leading-relaxed">{r.motivo_riesgo || "Empresa identificada en lista negra SAT 69-B, OFAC u otra fuente de riesgo."}</div>
              </div>
            </div>
          )}
          {/* Score */}
          <div className="px-6 py-5 border-b border-zinc-800 flex items-center gap-6">
            <div className="relative shrink-0">
              <svg width="112" height="112" viewBox="0 0 112 112">
                <circle cx="56" cy="56" r="48" fill="none" stroke="#27272a" strokeWidth="8"/>
                <circle cx="56" cy="56" r="48" fill="none" stroke={l.color} strokeWidth="8"
                  strokeDasharray={`${dash} ${circ-dash}`} strokeLinecap="round" transform="rotate(-90 56 56)"
                  style={{transition:"stroke-dasharray 1s ease"}}/>
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-2xl font-black text-gray-300">{r.score}</span>
                <span className="text-xs text-gray-300">score</span>
              </div>
            </div>
            <div className="flex-1">
              <div className="flex items-center gap-2 mb-2">
                <span className="text-lg">{l.emoji}</span>
                <span className="font-bold text-sm" style={{color:l.color}}>{l.label} potencial</span>
              </div>
              <p className="text-zinc-400 text-sm leading-relaxed">{r.resumen}</p>
            </div>
          </div>
          {/* Señales */}
          <div className="px-6 py-4 border-b border-zinc-800 grid grid-cols-2 gap-3">
            {[["Operaciones internacionales", r.señales?.operaciones_internacionales??0, 35],
              ["Volumen estimado", r.señales?.volumen_estimado??0, 25],
              ["Sector favorable", r.señales?.sector_favorable??0, 20],
              ["Tamaño empresa", r.señales?.tamaño_empresa??0, 20]].map(([lbl,val,mx])=>(
              <div key={lbl}>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-gray-500">{lbl}</span>
                  <span className="text-gray-600">{val}/{mx}</span>
                </div>
                <div className="h-1.5 bg-zinc-800 rounded-full overflow-hidden">
                  <div className="h-full bg-teal-500 rounded-full" style={{width:`${(val/mx)*100}%`,transition:"width 0.8s ease"}}/>
                </div>
              </div>
            ))}
          </div>
          {/* Indicios */}
          <div className="px-6 py-4 border-b border-zinc-800 grid sm:grid-cols-2 gap-4">
            <div>
              <div className="text-xs text-gray-300 uppercase tracking-wider mb-2">✅ Positivos</div>
              <div className="flex flex-wrap gap-1.5">
                {r.indicios_positivos?.map((t,i)=>(
                  <span key={i} className="px-2 py-1 rounded-lg text-xs border" style={{background:"rgba(34,197,94,0.1)",borderColor:"rgba(34,197,94,0.3)",color:"#4ade80"}}>{t}</span>
                ))}
              </div>
            </div>
            <div>
              <div className="text-xs text-gray-300 uppercase tracking-wider mb-2">⚠️ Negativos</div>
              <div className="flex flex-wrap gap-1.5">
                {r.indicios_negativos?.map((t,i)=>(
                  <span key={i} className="px-2 py-1 rounded-lg text-xs border" style={{background:"rgba(239,68,68,0.1)",borderColor:"rgba(239,68,68,0.3)",color:"#f87171"}}>{t}</span>
                ))}
              </div>
            </div>
          </div>
          {/* Estrategia */}
          <div className="px-6 py-4 border-b border-white/5">
            <div className="text-xs text-gray-300 uppercase tracking-wider mb-3">🎯 Estrategia de contacto</div>
            <div className="grid sm:grid-cols-2 gap-3">
              <div className="bg-zinc-800 rounded-xl px-4 py-3">
                <div className="text-xs text-gray-300 mb-1">Cargo objetivo</div>
                <div className="text-white font-semibold text-sm">{r.cargo_objetivo||"Director de Finanzas"}</div>
              </div>
              <div className="bg-zinc-800 rounded-xl px-4 py-3">
                <div className="text-xs text-gray-300 mb-1">Apertura sugerida</div>
                <div className="text-zinc-300 text-sm italic">"{r.opener}"</div>
              </div>
            </div>
          </div>
          {/* Recomendación */}
          <div className="px-6 py-4 flex items-center justify-between">
            <div>
              <span className="text-xs text-gray-300">Recomendación: </span>
              <span className="font-bold text-sm" style={{color:l.color}}>{l.emoji} {r.recomendacion}</span>
            </div>
            <div className="flex gap-2">
              <a href={`https://www.google.com/search?q=${encodeURIComponent(empresa)}+veritrade`} target="_blank" rel="noreferrer"
                className="px-3 py-1.5 text-xs border border-zinc-700 rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800 transition-all">Veritrade</a>
              <a href={`https://www.linkedin.com/sales/search/people?keywords=${encodeURIComponent(empresa)}`} target="_blank" rel="noreferrer"
                className="px-3 py-1.5 text-xs border border-zinc-700 rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800 transition-all">LinkedIn</a>
              <button onClick={()=>onGuardar(r)} className="px-4 py-1.5 text-xs bg-teal-500 hover:bg-orange-500 text-black font-bold rounded-xl transition-all">
                + Guardar en CRM
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────
// SUBCOMPONENTE: PENDIENTES DE HOY
// ─────────────────────────────────────────────
// ─────────────────────────────────────────────
// SESIÓN N: SCORE DE URGENCIA DINÁMICO
// ─────────────────────────────────────────────
function calcularUrgencia(p) {
  let pts = 0;

  // Tipo base
  if (p.tipo === "vencido")      pts += 50;
  else if (p.tipo === "hoy")     pts += 30;
  else if (p.tipo === "manana")  pts += 15;
  else if (p.tipo === "sin_contacto") pts += 20;

  // Días sin contacto (sin_contacto)
  if (p.tipo === "sin_contacto" && p.diasSin !== null) {
    pts += Math.min(p.diasSin * 1.5, 30);
  }

  // Estatus de la empresa
  const estatus = p.empresa?.estatus || "";
  if (estatus === "caliente")   pts += 20;
  else if (estatus === "contactado") pts += 10;
  else if (estatus === "frio")  pts -= 5;

  // Clasificación A/B/C
  const clase = CLASIFICACION_ABC(p.empresa);
  if (clase === "A")      pts += 15;
  else if (clase === "B") pts += 8;

  // Etapa pipeline
  const etapa = p.empresa?.etapa || "";
  if (etapa === "negociando" || etapa === "propuesta") pts += 12;
  else if (etapa === "cerrado") pts -= 20;

  // Score IA
  const score = p.empresa?.score ?? 0;
  pts += Math.round(score * 0.1);

  return Math.max(0, Math.min(100, Math.round(pts)));
}

function UrgenciaBadge({ score }) {
  if (score >= 70) return (
    <span className="text-xs font-bold px-1.5 py-0.5 rounded-lg shrink-0"
      style={{background:"rgba(226,75,74,0.15)", color:"#f87171", border:"1px solid rgba(226,75,74,0.3)"}}>
      🔴 {score}
    </span>
  );
  if (score >= 40) return (
    <span className="text-xs font-bold px-1.5 py-0.5 rounded-lg shrink-0"
      style={{background:"rgba(8,145,178,0.15)", color:"#22d3ee", border:"1px solid rgba(8,145,178,0.3)"}}>
      🟡 {score}
    </span>
  );
  return (
    <span className="text-xs font-bold px-1.5 py-0.5 rounded-lg shrink-0"
      style={{background:"rgba(34,197,94,0.1)", color:"#4ade80", border:"1px solid rgba(34,197,94,0.25)"}}>
      🟢 {score}
    </span>
  );
}

function PendientesHoy({ empresas, onAbrirEmpresa, userId }) {
  const [pendientes, setPendientes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState("activos");
  const [estados, setEstados] = useState(() => {
    try { return JSON.parse(localStorage.getItem("pendientes_estados") || "{}"); } catch { return {}; }
  });
  const [modalPendiente, setModalPendiente] = useState(null); // para editar recordatorio inline

  const getKey = (p) => p.tipo === "sin_contacto" ? `sc_${p.empresa.id}` : `rec_${p.interaccion?.id}`;
  const getEstado = (p) => estados[getKey(p)] || "activo";

  const [prioridades, setPrioridades] = useState(() => {
    try { return JSON.parse(localStorage.getItem("pendientes_prioridades") || "{}"); } catch { return {}; }
  });
  const getPrioridad = (p) => prioridades[getKey(p)] ?? 0;
  const ajustarPrioridad = (p, delta) => {
    const key = getKey(p);
    const valor = (prioridades[key] ?? 0) + delta;
    const nuevo = { ...prioridades, [key]: valor };
    setPrioridades(nuevo);
    try { localStorage.setItem("pendientes_prioridades", JSON.stringify(nuevo)); } catch {}
    apiFetch('/api/pendientes-estados', { method: 'POST', body: { key, prioridad: valor } }).catch(console.warn);
  };
  const setEstadoPendiente = (p, nuevoEstado) => {
    const key = getKey(p);
    const nuevo = { ...estados, [key]: nuevoEstado };
    setEstados(nuevo);
    try { localStorage.setItem("pendientes_estados", JSON.stringify(nuevo)); } catch {}
    apiFetch('/api/pendientes-estados', { method: 'POST', body: { key, estado: nuevoEstado } }).catch(console.warn);
  };

  // Actualizar interacción en la lista local
  const actualizarInteraccion = (id, cambios) => {
    setPendientes(prev => prev.map(p =>
      p.interaccion?.id === id ? { ...p, interaccion: { ...p.interaccion, ...cambios } } : p
    ));
  };
  const eliminarInteraccion = (id) => {
    setPendientes(prev => prev.filter(p => p.interaccion?.id !== id));
  };

  const [recargando, setRecargando] = useState(false);

  const cargar = useCallback(async () => {
    setLoading(true);
    try {
      const ahora = new Date();
      const hoy = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate());
      const manana = new Date(hoy); manana.setDate(hoy.getDate() + 1);
      const pasadoManana = new Date(hoy); pasadoManana.setDate(hoy.getDate() + 2);
      const proximos7 = new Date(hoy); proximos7.setDate(hoy.getDate() + 14);
      const hace7 = new Date(hoy); hace7.setDate(hoy.getDate() - 7);
      const items = [];

      // ── Recordatorios: una sola llamada para TODAS las empresas ──
      const recs = await apiFetch('/api/recordatorios-pendientes');
      (Array.isArray(recs) ? recs : []).forEach(i => {
        // Filtrar por usuario del recordatorio
        if (userId && i.user_id && i.user_id !== userId) return;
        const empresa = { id: i.empresa_id, nombre: i.empresaNombre, estatus: i.empresaEstatus };
        const f = new Date(i.fecha_programada);
        if (f < hoy)       items.push({ tipo: "vencido", empresa, interaccion: i, fecha: f });
        else if (f < manana) items.push({ tipo: "hoy",    empresa, interaccion: i, fecha: f });
        else if (f < pasadoManana) items.push({ tipo: "manana", empresa, interaccion: i, fecha: f });
        else if (f < proximos7) items.push({ tipo: "proximos", empresa, interaccion: i, fecha: f });
      });

      // ── Sin contacto: excluir empresas con recordatorio futuro pendiente
      //    o con recordatorio vencido que siga ACTIVO (no archivado/eliminado) ──
      // Estados desde Supabase (fuente de verdad), localStorage como caché/fallback
      let estadosLS = {};
      try {
        const rows = await apiFetch('/api/pendientes-estados');
        if (Array.isArray(rows) && rows.length) {
          const est = {}, pri = {};
          rows.forEach(r => {
            if (r.estado && r.estado !== 'activo') est[r.key] = r.estado;
            if (r.prioridad) pri[r.key] = r.prioridad;
          });
          estadosLS = est;
          setEstados(est); setPrioridades(pri);
          try {
            localStorage.setItem("pendientes_estados", JSON.stringify(est));
            localStorage.setItem("pendientes_prioridades", JSON.stringify(pri));
          } catch {}
        } else {
          // Servidor vacío: migrar lo que exista en localStorage (una sola vez)
          let localEst = {}, localPri = {};
          try { localEst = JSON.parse(localStorage.getItem("pendientes_estados") || "{}"); } catch {}
          try { localPri = JSON.parse(localStorage.getItem("pendientes_prioridades") || "{}"); } catch {}
          estadosLS = localEst;
          const keys = new Set([...Object.keys(localEst), ...Object.keys(localPri)]);
          keys.forEach(k => apiFetch('/api/pendientes-estados', {
            method: 'POST',
            body: { key: k, estado: localEst[k], prioridad: localPri[k] }
          }).catch(() => {}));
        }
      } catch {
        // Offline / error: usar caché local
        try { estadosLS = JSON.parse(localStorage.getItem("pendientes_estados") || "{}"); } catch {}
      }
      const empresasConRecFuturo = new Set(
        (Array.isArray(recs) ? recs : [])
          .filter(i => {
            if (userId && i.user_id && i.user_id !== userId) return false;
            const f = new Date(i.fecha_programada);
            if (f >= hoy) return true; // recordatorio futuro
            const estadoRec = estadosLS[`rec_${i.id}`] || "activo";
            return estadoRec === "activo"; // vencido aún visible → no duplicar
          })
          .map(i => i.empresa_id)
      );
      const ultimaActividad = await apiFetch('/api/sin-contacto');
      empresas.forEach(empresa => {
        if (empresa.estatus === "descartado") return;
        if (empresasConRecFuturo.has(empresa.id)) return; // ya tiene recordatorio futuro
        // Solo mostrar empresas asignadas al usuario actual
        if (userId && empresa.asignado_a && empresa.asignado_a !== userId) return;
        const ultimaFecha = ultimaActividad[empresa.id] ? new Date(ultimaActividad[empresa.id]) : null;
        const sinActividad = !ultimaFecha || ultimaFecha < hace7;
        if (sinActividad) {
          const diasSin = ultimaFecha ? Math.floor((ahora - ultimaFecha) / (1000*60*60*24)) : null;
          items.push({ tipo: "sin_contacto", empresa, diasSin, fecha: ultimaFecha });
        }
      });

      // Calcular urgencia para cada item
      items.forEach(p => { p.urgencia = calcularUrgencia(p); });
      // Ordenar: tipo primero (vencido→hoy→mañana→sin_contacto), urgencia como desempate dentro del mismo tipo
      const tipoPeso = { vencido: 0, hoy: 1, manana: 2, proximos: 3, sin_contacto: 4 };
      items.sort((a, b) => {
        const tp = (tipoPeso[a.tipo] ?? 9) - (tipoPeso[b.tipo] ?? 9);
        if (tp !== 0) return tp;
        return b.urgencia - a.urgencia || (a.fecha && b.fecha ? a.fecha - b.fecha : 0);
      });
      setPendientes(items.slice(0, 300));
    } catch(e) { console.warn(e); }
    setLoading(false);
  }, [empresas]);

  useEffect(() => {
    if (empresas.length > 0) cargar();
    else setLoading(false);
  }, [cargar]);

  // Recargar cuando se crea un recordatorio desde cualquier vista
  useEffect(() => {
    const handler = () => cargar();
    window.addEventListener("agata:recordatorio_creado", handler);
    return () => window.removeEventListener("agata:recordatorio_creado", handler);
  }, [cargar]);

  const tipoCfg = {
    vencido:     { label: "Vencido",              color: "#E24B4A", bg: "rgba(226,75,74,0.1)",   border: "rgba(226,75,74,0.3)",   emoji: "⚠️" },
    hoy:         { label: "Hoy",                  color: "#0891b2", bg: "rgba(8,145,178,0.1)",  border: "rgba(8,145,178,0.3)",  emoji: "⏰" },
    manana:      { label: "Mañana",               color: "#378ADD", bg: "rgba(55,138,221,0.1)",  border: "rgba(55,138,221,0.3)",  emoji: "📅" },
    proximos:    { label: "Próximos 7 días",       color: "#639922", bg: "rgba(99,153,34,0.1)",   border: "rgba(99,153,34,0.3)",   emoji: "🗓️" },
    sin_contacto:{ label: "+7 días sin contacto", color: "#888780", bg: "rgba(136,135,128,0.1)", border: "rgba(136,135,128,0.3)", emoji: "💤" },
  };

  const fmtHora = iso => new Date(iso).toLocaleString("es-MX", { day:"2-digit", month:"short", hour:"2-digit", minute:"2-digit", hour12:true });

  const activos      = pendientes.filter(p => getEstado(p) === "activo");
  const compactados  = pendientes.filter(p => getEstado(p) === "compactado");

  const contadores = {
    vencidos:    activos.filter(p => p.tipo === "vencido").length,
    hoy_:        activos.filter(p => p.tipo === "hoy").length,
    manana_:     activos.filter(p => p.tipo === "manana").length,
    proximos:    activos.filter(p => p.tipo === "proximos").length,
    sinContacto_:activos.filter(p => p.tipo === "sin_contacto").length,
  };

  if (loading) return (
    <div className="rounded-2xl border border-white/5 p-5" style={{background:"#1e2433"}}>
      <div className="flex items-center gap-2">
        <div className="w-2 h-2 rounded-full bg-teal-500 animate-pulse"/>
        <span className="text-sm text-gray-300">Cargando pendientes...</span>
      </div>
    </div>
  );

  if (pendientes.length === 0) return (
    <div className="rounded-2xl border border-white/5 p-5 flex items-center gap-4" style={{background:"#1e2433"}}>
      <div className="text-3xl">✅</div>
      <div>
        <div className="text-white font-semibold text-sm">Sin pendientes</div>
        <div className="text-zinc-500 text-xs mt-0.5">Todo al día — no hay recordatorios ni empresas sin contacto</div>
      </div>
    </div>
  );

  const listaActual = (tab === "activos" ? activos : compactados)
    .slice()
    .sort((a, b) => getPrioridad(b) - getPrioridad(a));

  return (
    <div className="rounded-2xl border border-white/5 overflow-hidden" style={{background:"#1e2433"}}>
      {/* Header */}
      <div className="px-5 py-4 border-b border-white/5">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-white">📋 Pendientes</h2>
              <button onClick={cargar} disabled={loading} title="Recargar pendientes"
                className="text-zinc-600 hover:text-teal-400 transition-colors text-sm disabled:opacity-40">↻</button>
            </div>
            <div className="flex items-center gap-2 mt-1 flex-wrap">
              {contadores.vencidos > 0     && <span className="text-xs px-2 py-0.5 rounded-full" style={{background:"rgba(226,75,74,0.15)",color:"#E24B4A"}}>⚠️ {contadores.vencidos} vencido{contadores.vencidos>1?"s":""}</span>}
              {contadores.hoy_ > 0         && <span className="text-xs px-2 py-0.5 rounded-full" style={{background:"rgba(8,145,178,0.15)",color:"#0891b2"}}>⏰ {contadores.hoy_} hoy</span>}
              {contadores.manana_ > 0      && <span className="text-xs px-2 py-0.5 rounded-full" style={{background:"rgba(55,138,221,0.15)",color:"#378ADD"}}>📅 {contadores.manana_} mañana</span>}
          {(contadores.proximos||0) > 0 && <span className="text-xs px-2 py-0.5 rounded-full" style={{background:"rgba(99,153,34,0.15)",color:"#639922"}}>🗓️ {contadores.proximos} próximos</span>}
              {contadores.sinContacto_ > 0 && <span className="text-xs px-2 py-0.5 rounded-full" style={{background:"rgba(136,135,128,0.15)",color:"#888780"}}>💤 {contadores.sinContacto_} sin contacto</span>}
            </div>
          </div>
          {/* Tabs */}
          <div className="flex border border-zinc-700 rounded-xl overflow-hidden text-xs">
            <button onClick={()=>setTab("activos")}
              className={`px-3 py-1.5 transition-colors ${tab==="activos"?"bg-zinc-700 text-white":"text-zinc-500 hover:text-gray-300"}`}>
              🔍 Activos ({activos.length})
            </button>
            <button onClick={()=>setTab("compactados")}
              className={`px-3 py-1.5 transition-colors ${tab==="compactados"?"bg-zinc-700 text-white":"text-zinc-500 hover:text-gray-300"}`}>
              📦 Archivados ({compactados.length})
            </button>
          </div>
        </div>
      </div>

      {/* Lista */}
      {listaActual.length === 0 ? (
        <div className="px-5 py-8 text-center">
          <div className="text-2xl mb-2">{tab==="activos"?"✅":"📭"}</div>
          <div className="text-zinc-500 text-sm">
            {tab==="activos" ? "No hay pendientes activos" : "No hay pendientes archivados"}
          </div>
        </div>
      ) : (
        <div className="divide-y divide-zinc-800/50 max-h-96 overflow-y-auto">
          {listaActual.map((p, i) => {
            const tc = tipoCfg[p.tipo];
            return (
              <div key={i} className={`flex items-start gap-3 px-5 py-3 transition-colors group ${tab==="compactados"?"opacity-60 hover:opacity-100":"hover:bg-white/3"}`}>
                {/* Badge tipo */}
                <span className="text-xs px-2 py-0.5 rounded-full shrink-0 mt-0.5 font-medium"
                  style={{background: tc.bg, border: `1px solid ${tc.border}`, color: tc.color}}>
                  {tc.emoji} {tc.label}
                </span>
                {/* Info */}
                <div className="flex-1 min-w-0">
                  <button onClick={() => p.interaccion ? setModalPendiente(p) : onAbrirEmpresa(p.empresa)}
                    className="text-sm font-medium text-teal-400 hover:text-teal-300 truncate block text-left transition-colors">
                    {p.empresa.nombre}
                  </button>
                  {p.tipo !== "sin_contacto" && p.interaccion && (
                    <p className="text-xs text-gray-300 truncate mt-0.5">{p.interaccion.nota}</p>
                  )}
                  {p.tipo === "sin_contacto" && (
                    <p className="text-xs text-gray-300 mt-0.5">
                      {p.diasSin !== null ? `Hace ${p.diasSin} días` : "Sin interacciones registradas"}
                      {" · "}{p.empresa.estatus}
                    </p>
                  )}
                </div>
                {/* Urgencia + Fecha */}
                <div className="flex flex-col items-end gap-1 shrink-0">
                  <UrgenciaBadge score={p.urgencia ?? 0} />
                  <div className="text-xs text-gray-300 hidden sm:block">
                    {p.tipo !== "sin_contacto" && p.interaccion?.fecha_programada && fmtHora(p.interaccion.fecha_programada)}
                  </div>
                </div>
                {/* Acciones */}
                <div className="flex items-center gap-1 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
                  {tab === "activos" && (
                    <div className="flex flex-col gap-0.5 mr-1">
                      <button onClick={() => ajustarPrioridad(p, 1)} title="Subir prioridad"
                        className="text-xs px-1.5 py-0.5 rounded bg-zinc-700/50 hover:bg-teal-500/20 text-zinc-500 hover:text-teal-400 transition-all leading-none">▲</button>
                      <button onClick={() => ajustarPrioridad(p, -1)} title="Bajar prioridad"
                        className="text-xs px-1.5 py-0.5 rounded bg-zinc-700/50 hover:bg-zinc-600 text-zinc-500 hover:text-zinc-300 transition-all leading-none">▼</button>
                    </div>
                  )}
                  {tab === "activos" ? (
                    <>
                      <button onClick={() => setEstadoPendiente(p, "compactado")}
                        title="Archivar"
                        className="text-xs px-2 py-1 rounded-lg bg-zinc-700/50 hover:bg-zinc-700 text-zinc-400 hover:text-zinc-200 transition-all">
                        📦
                      </button>
                      <button onClick={() => setEstadoPendiente(p, "eliminado")}
                        title="Eliminar"
                        className="text-xs px-2 py-1 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 hover:text-red-300 transition-all">
                        🗑
                      </button>
                    </>
                  ) : (
                    <>
                      <button onClick={() => setEstadoPendiente(p, "activo")}
                        title="Restaurar"
                        className="text-xs px-2 py-1 rounded-lg bg-zinc-700/50 hover:bg-zinc-700 text-zinc-400 hover:text-zinc-200 transition-all">
                        🔄
                      </button>
                      <button onClick={() => setEstadoPendiente(p, "eliminado")}
                        title="Eliminar definitivamente"
                        className="text-xs px-2 py-1 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 hover:text-red-300 transition-all">
                        🗑
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal inline editar recordatorio — sin cambiar de vista */}
      {modalPendiente && modalPendiente.interaccion && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={()=>setModalPendiente(null)}>
          <div className="bg-zinc-900 border border-zinc-700/60 rounded-2xl w-full max-w-sm shadow-2xl" onClick={e=>e.stopPropagation()}>
            <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between">
              <div>
                <div className="text-xs text-gray-300 uppercase tracking-wider">⏰ Recordatorio</div>
                <div className="text-white font-semibold text-sm mt-0.5">{modalPendiente.empresa.nombre}</div>
              </div>
              <button onClick={()=>setModalPendiente(null)} className="text-zinc-500 hover:text-white text-xl">×</button>
            </div>
            <ModalEventoEditable
              evento={{ ...modalPendiente.interaccion, empresaNombre: modalPendiente.empresa.nombre }}
              onClose={() => setModalPendiente(null)}
              onUpdate={(ev) => { actualizarInteraccion(ev.id, ev); setModalPendiente(null); }}
              onDelete={(id) => { eliminarInteraccion(id); setModalPendiente(null); }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// WIDGET: TIPO DE CAMBIO EN TIEMPO REAL
// ─────────────────────────────────────────────
function WidgetFX() {
  const [datos, setDatos] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [ultimaAct, setUltimaAct] = useState(null);

  const cargar = async () => {
    setLoading(true); setError(false);
    try {
      const res = await fetch(`${BACKEND_URL}/api/fx`);
      const data = await res.json();
      if (data.usdMxn || data.fixUsdMxn) {
        setDatos(data);
        setUltimaAct(new Date());
      } else throw new Error("sin datos");
    } catch {
      try {
        const res = await fetch("https://open.er-api.com/v6/latest/USD");
        const data = await res.json();
        if (data.result === "success") {
          const mxn = data.rates.MXN;
          const eur = data.rates.EUR;
          setDatos({ usdMxn: mxn, eurMxn: mxn/eur, usdEur: 1/eur, fuente: "ExchangeRate-API" });
          setUltimaAct(new Date());
        } else throw new Error();
      } catch { setError(true); }
    }
    setLoading(false);
  };

  useEffect(() => { cargar(); }, []);
  useEffect(() => {
    const interval = setInterval(cargar, 60 * 60 * 1000);
    return () => clearInterval(interval);
  }, []);

  const fmt4 = (n) => n != null ? n.toFixed(4) : "—";
  const fmt2 = (n) => n != null ? n.toFixed(2) : "—";

  if (loading) return (
    <div className="rounded-2xl border border-white/5 px-5 py-4 flex items-center gap-3" style={{background:"#1e2433"}}>
      <div className="w-2 h-2 rounded-full bg-teal-500 animate-pulse"/>
      <span className="text-xs text-gray-300">Cargando tipo de cambio...</span>
    </div>
  );

  if (error) return (
    <div className="rounded-2xl border border-white/5 px-5 py-4 flex items-center justify-between" style={{background:"#1e2433"}}>
      <span className="text-xs text-gray-300">No se pudo obtener el tipo de cambio</span>
      <button onClick={cargar} className="text-xs text-teal-500 hover:text-teal-400">Reintentar</button>
    </div>
  );

  const hasFix = datos?.fixUsdMxn != null;
  const hasMercado = datos?.usdMxn != null;
  const diferencial = hasFix && hasMercado ? (datos.usdMxn - datos.fixUsdMxn) : null;

  return (
    <div className="rounded-2xl border border-white/5 px-5 py-4 space-y-4" style={{background:"#1e2433"}}>
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">💱 Tipo de cambio</span>
            {ultimaAct && <span className="text-xs text-gray-400">· act. {ultimaAct.toLocaleTimeString("es-MX",{hour:"2-digit",minute:"2-digit"})}</span>}
            {datos?.cached && <span className="text-xs text-gray-400">· caché</span>}
          </div>
          <p className="text-xs text-teal-500 italic">⚠️ Tipo de cambio informativo, favor de validar en fuentes oficiales antes de pactar operaciones.</p>
        </div>
        <button onClick={cargar} className="text-zinc-600 hover:text-teal-400 transition-colors shrink-0 text-sm">↻</button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {/* Panel FIX Banxico */}
        <div className={`rounded-xl p-4 border ${hasFix ? "bg-teal-500/8 border-teal-500/25" : "bg-zinc-800/30 border-zinc-700/40"}`}>
          <div className="flex items-center gap-2 mb-3">
            <span className="text-xs font-bold uppercase tracking-wider text-teal-400">🏦 FIX Banxico</span>
            {hasFix
              ? <span className="text-xs text-gray-300">Oficial · {datos.fixFecha}</span>
              : <span className="text-xs text-gray-300">No disponible hoy</span>}
          </div>
          {hasFix ? (
            <>
              <div className="text-xs text-gray-300 mb-0.5">USD / MXN</div>
              <div className="text-3xl font-black text-gray-300">{fmt2(datos.fixUsdMxn)}</div>
              <div className="text-xs text-gray-300 mt-0.5">{fmt4(datos.fixUsdMxn)}</div>
              <div className="text-xs text-gray-300 mt-2 leading-relaxed">Tasa oficial para solventar obligaciones en USD pagaderas en México (DOF)</div>
              <a href="https://www.banxico.org.mx/tipcamb/tipCamMIAction.do?idioma=sp" target="_blank" rel="noreferrer"
                className="inline-flex items-center gap-1 mt-2 text-xs text-gray-400 hover:text-teal-400 transition-colors">
                Ver tabla oficial Banxico →
              </a>
            </>
          ) : (
            <div className="text-xs text-gray-300">Banxico publica el FIX en días hábiles bancarios</div>
          )}
        </div>

        {/* Panel referencia mercado */}
        <div className="bg-zinc-800/30 border border-zinc-700/40 rounded-xl p-4">
          <div className="flex items-center gap-2 mb-3">
            <span className="text-xs font-bold uppercase tracking-wider text-gray-400">📊 Referencia mercado</span>
            <span className="text-xs text-gray-300">Intradía</span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {[["USD/MXN", datos?.usdMxn], ["EUR/MXN", datos?.eurMxn], ["USD/EUR", datos?.usdEur]].map(([label, val]) => (
              <div key={label} className="text-center">
                <div className="text-xs text-gray-300 mb-1">{label}</div>
                <div className="text-base font-black text-white">{fmt2(val)}</div>
                <div className="text-xs text-gray-400">{fmt4(val)}</div>
              </div>
            ))}
          </div>
          {diferencial !== null && (
            <div className="mt-3 pt-2 border-t border-zinc-700/40 text-xs text-center">
              <span className="text-gray-600">Diferencial vs FIX: </span>
              <span className={`font-bold ${Math.abs(diferencial) > 0.3 ? "text-teal-400" : "text-gray-500"}`}>
                {diferencial >= 0 ? "+" : ""}{diferencial.toFixed(4)} MXN
              </span>
            </div>
          )}
        </div>
      </div>

      <div className="text-xs text-gray-400 text-right">Se actualiza cada hora · {datos?.fuente || "ExchangeRate-API"}</div>
    </div>
  );
}

// ─────────────────────────────────────────────
// VIEW: DASHBOARD
// ─────────────────────────────────────────────
function Dashboard({ empresas, setVista, onAbrirEmpresa, userId }) {
  const stats = useMemo(() => ({
    total: empresas.length,
    calientes: empresas.filter(e=>e.estatus==="caliente").length,
    veritrade: empresas.filter(e=>e.veritrade).length,
    contactados: empresas.filter(e=>e.estatus==="contactado").length,
    conScore: empresas.filter(e=>e.score!==null).length,
    avgScore: empresas.filter(e=>e.score!==null).length
      ? Math.round(empresas.filter(e=>e.score!==null).reduce((a,e)=>a+e.score,0)/empresas.filter(e=>e.score!==null).length)
      : null,
  }), [empresas]);

  const pipeline = Object.entries(ESTATUS_CFG).map(([k,v])=>({
    key: k, ...v, count: empresas.filter(e=>e.estatus===k).length
  }));

  const topProspectos = [...empresas].filter(e=>e.score!==null).sort((a,b)=>b.score-a.score).slice(0,5);

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between">
        <div>
          <p className="text-xs text-teal-500/70 uppercase tracking-widest font-medium mb-1">Xending Global Payments</p>
          <h1 className="text-3xl font-black text-white tracking-tight">Dashboard</h1>
          <p className="text-zinc-500 text-sm mt-1">{new Date().toLocaleDateString("es-MX",{weekday:"long",day:"numeric",month:"long"})}</p>
        </div>
        <div className="text-right hidden sm:block">
          <div className="text-xs text-gray-300">Total empresas CRM</div>
          <div className="text-2xl font-black text-gray-300">{empresas.length} <span className="text-sm font-normal text-gray-500">registradas</span></div>
        </div>
      </div>

      {/* Pendientes de hoy */}
      <PendientesHoy empresas={empresas} onAbrirEmpresa={onAbrirEmpresa} userId={userId} />

      {/* Tipo de cambio en tiempo real */}
      <WidgetFX />

      {/* Kanban resumen */}
      <div className="rounded-2xl border border-white/5 p-5" style={{background:"#1e2433"}}>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-semibold text-zinc-400 uppercase tracking-wider">📋 Pipeline — Vista rápida</h2>
          <button onClick={()=>setVista("crm")} className="text-xs text-teal-500 hover:text-teal-400 transition-colors">Ver CRM →</button>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {["caliente","frio","contactado","descartado"].map(col=>{
            const cfg = ESTATUS_CFG[col];
            const items = empresas.filter(e=>e.estatus===col);
            return (
              <div key={col} className="bg-zinc-800/40 border border-zinc-700/40 rounded-xl overflow-hidden">
                <div className="px-3 py-2 border-b border-zinc-700/40 flex items-center justify-between">
                  <span className="text-xs font-semibold" style={{color:cfg.text}}>{cfg.emoji} {cfg.label}</span>
                  <span className="text-xs text-gray-300 bg-zinc-800 px-1.5 py-0.5 rounded">{items.length}</span>
                </div>
                <div className="p-2 space-y-1.5 max-h-48 overflow-y-auto">
                  {items.slice(0,6).map(e=>(
                    <div key={e.id} className="bg-zinc-800/60 border border-zinc-700/30 rounded-lg px-2.5 py-1.5">
                      <div className="text-xs font-medium text-white truncate leading-snug">{e.nombre}</div>
                      <div className="flex items-center gap-1.5 mt-1">
                        {e.score!==null&&<ScorePill score={e.score}/>}
                        {e.veritrade&&<span className="text-xs text-emerald-600">✅</span>}
                      </div>
                    </div>
                  ))}
                  {items.length===0&&<div className="text-xs text-gray-400 text-center py-4">Vacío</div>}
                  {items.length>6&&<div className="text-xs text-gray-300 text-center py-1">+{items.length-6} más</div>}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Sesión de análisis */}
      <SesionAnalisis />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard icon="🏢" label="Total empresas" value={stats.total} />
        <StatCard icon="🔥" label="Prospectos calientes" value={stats.calientes} sub={`${Math.round(stats.calientes/Math.max(1,stats.total)*100)}% del total`} />
        <StatCard icon="✅" label="Verificados Veritrade" value={stats.veritrade} />
        <StatCard icon="🤖" label="Score promedio IA" value={stats.avgScore ?? "—"} sub={`${stats.conScore} analizados`} />
      </div>

      {/* Pipeline */}
      <div className="rounded-2xl border border-white/5 p-5" style={{background:"#1e2433"}}>
        <h2 className="text-sm font-semibold text-zinc-400 uppercase tracking-wider mb-4">Pipeline por estatus</h2>
        <div className="space-y-3">
          {pipeline.map(p => (
            <div key={p.key} className="flex items-center gap-3">
              <div className="w-24 text-xs text-gray-300 shrink-0">{p.emoji} {p.label}</div>
              <div className="flex-1 h-6 bg-zinc-800 rounded-lg overflow-hidden relative">
                <div className="h-full rounded-lg transition-all duration-700"
                  style={{width:`${(p.count/Math.max(1,stats.total))*100}%`, background: p.text}}/>
              </div>
              <div className="w-6 text-xs text-zinc-400 text-right">{p.count}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Top prospectos */}
      {topProspectos.length > 0 && (
        <div className="rounded-2xl border border-white/5 p-5" style={{background:"#1e2433"}}>
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-zinc-400 uppercase tracking-wider">Top prospectos por score IA</h2>
            <button onClick={()=>setVista("crm")} className="text-xs text-teal-500 hover:text-teal-400">Ver todos →</button>
          </div>
          <div className="space-y-2">
            {topProspectos.map((e,i) => {
              const l = SCORE_LEVEL(e.score);
              return (
                <div key={e.id} className="flex items-center gap-3 px-4 py-3 bg-zinc-800/50 rounded-xl">
                  <div className="w-6 text-xs text-gray-300 font-bold">#{i+1}</div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate" style={{color:"#5ecbd8"}}>{e.nombre}</div>
                    <div className="text-xs text-gray-300">{e.sector}</div>
                  </div>
                  <ClasificacionBadge empresa={e} />
                  <ScorePill score={e.score} />
                  <EstatusBadge estatus={e.estatus} />
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* CTA */}
      <div className="grid sm:grid-cols-2 gap-3">
        <button onClick={()=>setVista("ia")} className="flex items-center gap-4 bg-zinc-900 border border-zinc-800 hover:border-teal-500/50 rounded-2xl p-5 text-left transition-all group">
          <div className="w-12 h-12 bg-teal-500/10 border border-teal-500/20 rounded-xl flex items-center justify-center text-2xl group-hover:scale-110 transition-transform">🤖</div>
          <div>
            <div className="text-white font-semibold">Calificador IA</div>
            <div className="text-xs text-gray-300 mt-0.5">Analiza nuevas empresas con IA + búsqueda web</div>
          </div>
        </button>
        <button onClick={()=>setVista("crm")} className="flex items-center gap-4 bg-zinc-900 border border-zinc-800 hover:border-zinc-600 rounded-2xl p-5 text-left transition-all group">
          <div className="w-12 h-12 bg-zinc-700/30 border border-zinc-700 rounded-xl flex items-center justify-center text-2xl group-hover:scale-110 transition-transform">📋</div>
          <div>
            <div className="text-white font-semibold">Base de datos CRM</div>
            <div className="text-xs text-gray-300 mt-0.5">Gestiona y filtra tu pipeline completo</div>
          </div>
        </button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────
// VIEW: CRM (Módulo 1)
// ─────────────────────────────────────────────
// ─────────────────────────────────────────────
// GENERADOR DE EMAIL IA
// ─────────────────────────────────────────────
function GeneradorEmailIA({ empresa, interacciones = [], usdMxn = null }) {
  const [abierto, setAbierto] = useState(false);
  const [canal, setCanal] = useState("whatsapp");
  const [mensaje, setMensaje] = useState(null);
  const [generando, setGenerando] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const [override, setOverride] = useState(null); // null = auto desde etapa

  const CANALES = [
    { key: "whatsapp", label: "💬 WhatsApp" },
    { key: "email",    label: "✉️ Email" },
  ];

  const OBJETIVOS = [
    { key: "primer_contacto", label: "Primer contacto" },
    { key: "seguimiento",     label: "Seguimiento" },
    { key: "propuesta",       label: "Propuesta" },
    { key: "reactivar",       label: "Reactivar" },
  ];

  // Auto-detectar objetivo desde etapa del pipeline
  const ETAPA_OBJETIVO = {
    "sin_contactar": "primer_contacto",
    "contactado":    "seguimiento",
    "propuesta":     "propuesta",
    "negociando":    "seguimiento",
    "cerrado":       "seguimiento",
    "perdido":       "reactivar",
  };
  const objetivoAuto = ETAPA_OBJETIVO[empresa.etapa || "sin_contactar"] || "primer_contacto";
  const objetivo = override || objetivoAuto;

  // Plantillas FAC por etapa (base para el prompt)
  const PLANTILLAS = {
    "primer_contacto": canal === "whatsapp"
      ? "[Nombre], vi que [empresa] importa [producto]. Con el USD/MXN en [nivel], hay una ventana para asegurar tipo de cambio. ¿Vale la pena explorarlo? — Fernando | Xending"
      : "Asunto sin 'propuesta'. Apertura: dato de mercado + impacto en su sector. CTA: ¿Agendamos 15 min?",
    "seguimiento": canal === "whatsapp"
      ? "[Nombre], el USD/MXN tocó [nivel] tras [evento]. Para [empresa] esto representa aprox. [impacto] en su próxima compra. ¿Agendamos 15 min?"
      : "Ángulo nuevo: dato de mercado reciente + escenario de impacto para esta empresa específica.",
    "propuesta": canal === "whatsapp"
      ? "[Nombre], ¿pudiste revisar la propuesta? El peso [subió/bajó] X% esta semana — el timing empieza a importar. ¿Alguna duda rápida?"
      : "Recordar la propuesta enviada + dato de volatilidad reciente como urgencia. CTA directo.",
    "reactivar": canal === "whatsapp"
      ? "[Nombre], el contexto FX cambió desde que hablamos. [Dato concreto]. ¿Vale la pena retomarlo?"
      : "Ángulo completamente nuevo. Reconocer el tiempo transcurrido con dato concreto que lo justifica.",
  };

  const generar = async () => {
    setGenerando(true); setMensaje(null);
    try {
      const perfil    = empresa.analisis?.perfil_fx || "outbound";
      const fx_vol    = empresa.analisis?.fx_volumen_estimado || "";
      const cargo     = empresa.analisis?.cargo_objetivo || empresa.contacto || "Director de Finanzas";
      const opener    = empresa.analisis?.opener || "";
      const sector    = empresa.sector || "manufactura";
      const etapa     = empresa.etapa || "sin_contactar";
      const clase     = CLASIFICACION_ABC(empresa) || "C";
      const urgencia  = empresa._urgencia ?? null;

      // Última interacción no-recordatorio
      const ultInter  = [...interacciones]
        .filter(i => !i.es_recordatorio)
        .sort((a,b) => new Date(b.fecha) - new Date(a.fecha))[0];
      const diasSinContacto = ultInter
        ? Math.floor((Date.now() - new Date(ultInter.fecha)) / (1000*60*60*24))
        : null;

      const perfilDesc = perfil === "inbound"
        ? "exportadora/recibe divisas, necesita vender USD"
        : perfil === "outbound"
        ? "importadora/paga en USD, necesita comprar divisas"
        : "flujo mixto de divisas";

      const systemPrompt = `Eres Fernando Arroyo C., asesor financiero especializado en FX (USD/MXN, EUR/MXN) de Xending Global Payments.
Firma siempre: Fernando Arroyo C. | Xending Global Payments.
Tono: colega experto que comparte algo relevante — no vendedor, no catedrático. Profesional pero sin distancia. Directo sin ser brusco. Nunca genérico.

PRINCIPIOS FAC (no negociables):
- Específico sobre vago: siempre hay un nivel, fecha o porcentaje. Nunca "el peso mostró debilidad" — siempre "el peso cedió 0.4% tocando 17.42".
- Resultado sobre característica: no describas el instrumento, describe lo que evita o asegura. "Un forward te permite saber hoy cuántos pesos pagarás en noviembre."
- Activo sobre pasivo: el mercado hace cosas, los actores hacen cosas. Nunca "niveles de soporte fueron alcanzados".
- Directo sobre calificado: "el sesgo es alcista para el dólar esta semana", no "podría existir cierta presión alcista".
- Sin relleno: eliminar sin excepción — "en el contexto actual", "cabe mencionar", "es importante señalar", "en este sentido", "de cara a", "dicho lo anterior". Si una oración no aporta dato, análisis o acción — se elimina.

VOCABULARIO PROHIBIDO:
optimizar · agilizar · sinergia · robusto · innovador · solución integral · estratégico (adjetivo vacío) · potenciar · impulsar · fortalecer (sin dato) · adicionalmente · crucial · panorama (abstracto) · fundamental (adjetivo vacío) · subrayar · destacar · cabe señalar · es importante mencionar

FORMATO DE MENSAJES:
- WhatsApp: MÁXIMO 4 líneas. Apertura con señal de mercado o dato de la empresa. Nunca saludo corporativo ni presentación propia.
- Email: MÁXIMO 6 oraciones en el cuerpo. Una sola idea relevante.
- CTA único de baja fricción: "¿Vale la pena explorarlo?" / "¿Es buen momento para revisarlo?" / "¿Te mando una simulación rápida?"
- Nunca: "¿Tienes 30 minutos?" / "Quedo a tus órdenes"
- Seguimientos: ángulo nuevo siempre — dato de mercado, cambio de contexto, escenario de impacto. Nunca "solo paso a checar".
- Segunda persona (tú/tu empresa) domina sobre primera persona.

FILTRO ANTI-IA (aplicar antes de entregar):
Escanear y eliminar: frases -ing encadenadas ("reflejando la incertidumbre, contribuyendo a..."), hedging excesivo ("podría potencialmente considerarse"), conclusiones genéricas ("el futuro luce prometedor"), atribuciones vagas ("los expertos señalan"). El texto debe sonar a Fernando pensando en voz alta, no a un modelo generando lo más seguro. Tener una posición. Variar el ritmo. Ser específico sobre el impacto para el importador.

Responde SOLO con JSON válido, sin markdown ni texto adicional.`;

      const plantillaBase = PLANTILLAS[objetivo] || "";
      const objetivoLabel = OBJETIVOS.find(o=>o.key===objetivo)?.label || objetivo;

      const userPrompt = `Genera un mensaje de ${canal === "whatsapp" ? "WhatsApp" : "email"} para:

EMPRESA: ${empresa.nombre}
Sector: ${sector} | Perfil FX: ${perfilDesc}
Volumen estimado: ${fx_vol || "no determinado"}
Etapa pipeline: ${etapa} | Clase: ${clase?.clase || clase}${urgencia !== null ? ` | Urgencia: ${urgencia}/100` : ""}
Cargo objetivo: ${cargo}
${opener ? `Apertura sugerida por IA: "${opener}"` : ""}
${empresa.notas ? `Contexto CRM: ${empresa.notas}` : ""}
${ultInter ? `Última interacción: hace ${diasSinContacto} días — "${ultInter.nota}" (${ultInter.tipo})` : "Sin interacciones previas"}
${usdMxn ? `Tipo de cambio spot: USD/MXN ${usdMxn}` : ""}

Objetivo detectado desde etapa del pipeline: ${objetivoLabel}
Estructura base FAC para esta etapa: "${plantillaBase}"

${canal === "whatsapp" ? `Responde con JSON:
{"cuerpo": "mensaje WhatsApp máx 4 líneas — adaptado al contexto real de la empresa, no copiar la plantilla literalmente"}` : `Responde con JSON:
{"asunto": "línea de asunto específica (dato concreto, sin propuesta ni cotización)", "cuerpo": "email máx 6 oraciones — apertura con señal real, CTA baja fricción, firma: Fernando Arroyo C. | Xending Global Payments"}`}`;

      const res = await fetch(`${BACKEND_URL}/api/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(getToken() ? { "Authorization": `Bearer ${getToken()}` } : {}) },
        body: JSON.stringify({
          model: "claude-haiku-4-5-20251001",
          max_tokens: 500,
          system: systemPrompt,
          messages: [{ role: "user", content: userPrompt }],
        }),
      });
      const data = await res.json();
      const allTxtMsg = (data.content||[]).filter(b=>b.type==="text").map(b=>b.text||"").join("\n");
      const textBlock = allTxtMsg ? { text: allTxtMsg } : null;
      if (textBlock) {
        const raw = textBlock.text.replace(/```json|```/g,"").trim();
        const match = raw.match(/\{[\s\S]*\}/);
        if (match) {
          setMensaje(JSON.parse(match[0]));
          // Tracking: mensaje generado
          apiFetch('/api/tracking/mensaje', { method: 'POST', body: {
            empresa_id: empresa.id, tipo: 'mensaje', canal, etapa, objetivo, accion: 'generado'
          }}).catch(()=>{});
        }
      }
    } catch(e) { console.warn(e); }
    setGenerando(false);
  };

  const copiar = () => {
    if (!mensaje) return;
    const texto = canal === "email" && mensaje.asunto
      ? `Asunto: ${mensaje.asunto}

${mensaje.cuerpo}`
      : mensaje.cuerpo;
    navigator.clipboard.writeText(texto);
    setCopiado(true);
    setTimeout(() => setCopiado(false), 2000);
    // Tracking: mensaje copiado (intención de envío)
    apiFetch('/api/tracking/mensaje', { method: 'POST', body: {
      empresa_id: empresa.id, tipo: 'mensaje', canal, etapa, objetivo, accion: 'copiado'
    }}).catch(()=>{});
  };

  if (!empresa.analisis && !empresa.score) return null;

  return (
    <div className="px-6 py-4 border-t border-white/5">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">✨ Generador de mensaje IA</span>
          {empresa.analisis?.cargo_objetivo && (
            <span className="text-xs text-gray-300">→ {empresa.analisis.cargo_objetivo}</span>
          )}
        </div>
        <button onClick={()=>setAbierto(!abierto)}
          className="text-xs text-gray-300 hover:text-teal-400 transition-colors">
          {abierto ? "Ocultar ▲" : "Generar ▼"}
        </button>
      </div>

      {abierto && (
        <div className="space-y-3">
          {/* Canal + Objetivo */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-gray-300 block mb-1">Canal</label>
              <div className="flex rounded-xl overflow-hidden border border-white/8">
                {CANALES.map(c => (
                  <button key={c.key} onClick={()=>setCanal(c.key)}
                    className={`flex-1 py-2 text-xs font-medium transition-all ${canal===c.key?"bg-teal-500 text-black":"bg-zinc-800 text-zinc-400 hover:text-gray-200"}`}>
                    {c.label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="text-xs text-gray-300 block mb-1">
                Objetivo <span className="text-teal-500/60">{override ? "" : "· auto"}</span>
              </label>
              <select value={objetivo} onChange={e=>setOverride(e.target.value === objetivoAuto ? null : e.target.value)}
                className="w-full border border-white/10 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-teal-500" style={{background:"#1e2433"}}>
                {OBJETIVOS.map(o => (
                  <option key={o.key} value={o.key}>
                    {o.label}{o.key === objetivoAuto ? " ✦" : ""}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Contexto que se va a usar */}
          <div className="bg-zinc-800/40 rounded-xl px-3 py-2 text-xs text-gray-300 space-y-0.5">
            {usdMxn && <div>💱 USD/MXN: <span className="text-teal-400 font-medium">{usdMxn}</span></div>}
            {empresa.etapa && <div>📍 Etapa: <span className="text-gray-300">{empresa.etapa}</span></div>}
            {interacciones.filter(i=>!i.es_recordatorio).length > 0 && (
              <div>🕐 Última interacción: <span className="text-gray-300">
                {Math.floor((Date.now() - new Date([...interacciones].filter(i=>!i.es_recordatorio).sort((a,b)=>new Date(b.fecha)-new Date(a.fecha))[0]?.fecha)) / (1000*60*60*24))} días
              </span></div>
            )}
          </div>

          <button onClick={generar} disabled={generando}
            className="w-full px-4 py-2.5 text-sm bg-teal-500 hover:bg-orange-500 disabled:opacity-50 text-black font-bold rounded-xl transition-all">
            {generando ? "⏳ Generando..." : `✨ Generar ${canal === "whatsapp" ? "WhatsApp" : "email"}`}
          </button>

          {/* Resultado */}
          {mensaje && (
            <div className="bg-zinc-800/50 border border-zinc-700/40 rounded-xl overflow-hidden">
              {canal === "email" && mensaje.asunto && (
                <div className="px-4 py-3 border-b border-zinc-700/40">
                  <div className="text-xs text-gray-300 mb-0.5">Asunto</div>
                  <div className="text-sm font-semibold text-white">{mensaje.asunto}</div>
                </div>
              )}
              <div className="px-4 py-3">
                <div className="text-xs text-gray-300 mb-1.5">{canal === "whatsapp" ? "Mensaje" : "Cuerpo"}</div>
                <pre className="text-sm text-zinc-300 whitespace-pre-wrap font-sans leading-relaxed">{mensaje.cuerpo}</pre>
              </div>
              <div className="px-4 py-3 border-t border-zinc-700/40 flex gap-2">
                <button onClick={copiar}
                  className={`flex-1 px-3 py-2 text-xs font-bold rounded-xl transition-all ${copiado?"bg-green-500/20 text-green-400 border border-green-500/30":"bg-zinc-700 hover:bg-zinc-600 text-white"}`}>
                  {copiado ? "✅ Copiado" : "📋 Copiar"}
                </button>
                <button onClick={generar} disabled={generando}
                  className="px-3 py-2 text-xs border border-zinc-600 hover:bg-zinc-700 text-zinc-400 hover:text-white rounded-xl transition-all">
                  🔄 Regenerar
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// WRAPPER: GeneradorEmailIA con carga de interacciones y FX
// ─────────────────────────────────────────────
// ─────────────────────────────────────────────
// GENERADOR DE PROPUESTA EMAIL (CRO Skill)
// ─────────────────────────────────────────────
function GeneradorPropuesta({ empresa, interacciones = [], usdMxn = null }) {
  const [abierto, setAbierto] = useState(false);
  const [propuesta, setPropuesta] = useState(null);
  const [generando, setGenerando] = useState(false);
  const [copiado, setCopiado] = useState(false);

  const generar = async () => {
    setGenerando(true); setPropuesta(null);
    try {
      const perfil   = empresa.analisis?.perfil_fx || "outbound";
      const fx_vol   = empresa.analisis?.fx_volumen_estimado || "no determinado";
      const fx_nivel = empresa.analisis?.fx_nivel || "medio";
      const cargo    = empresa.analisis?.cargo_objetivo || empresa.contacto || "Director de Finanzas";
      const sector   = empresa.sector || "manufactura";
      const etapa    = empresa.etapa || "sin_contactar";
      const clase    = CLASIFICACION_ABC(empresa)?.clase || "C";
      const opener   = empresa.analisis?.opener || "";
      const notas    = empresa.notas || "";
      const ciudad   = empresa.ciudad || "";

      const perfilDesc = perfil === "inbound"
        ? "exportadora — recibe dolares y necesita venderlos al mejor tipo de cambio"
        : perfil === "outbound"
        ? "importadora — paga en dolares y necesita asegurar el tipo de cambio de sus compras"
        : "con flujo mixto de divisas";

      const spotNum = usdMxn ? parseFloat(usdMxn) : null;
      const fwd30   = spotNum ? (spotNum + 0.05).toFixed(4) : null;
      const fwd60   = spotNum ? (spotNum + 0.10).toFixed(4) : null;
      const fwd90   = spotNum ? (spotNum + 0.15).toFixed(4) : null;

      const systemPrompt = "Eres Fernando Arroyo C., asesor financiero especializado en FX (USD/MXN, EUR/MXN) de Xending Global Payments. " +
        "Escribes propuestas de cobertura para importadores y exportadores mexicanos. " +
        "Tono: colega experto que encontró una oportunidad específica — no vendedor, no comunicado bancario.\n\n" +
        "PRINCIPIOS FAC (no negociables):\n" +
        "- Específico sobre vago: siempre hay nivel, fecha o porcentaje. Si tienes el spot, úsalo. Si tienes el forward, ponlo.\n" +
        "- Resultado sobre característica: no describas el forward, di lo que evita. Ej: Sabes hoy cuántos pesos pagas en noviembre.\n" +
        "- Activo sobre pasivo: el mercado hace cosas. El prospecto puede hacer cosas.\n" +
        "- Directo sobre calificado: 'el sesgo es bajista para el peso', no 'podría existir cierta presión'.\n" +
        "- Sin relleno: eliminar — 'en el contexto actual', 'cabe mencionar', 'es importante señalar', 'de cara a', 'dicho lo anterior'.\n\n" +
        "VOCABULARIO PROHIBIDO:\n" +
        "optimizar · agilizar · sinergia · robusto · innovador · solución integral · estratégico (vacío) · potenciar · impulsar · adicionalmente · crucial · panorama (abstracto) · fundamental (vacío) · subrayar · destacar · cabe señalar\n\n" +
        "ESTRUCTURA DEL EMAIL:\n" +
        "- Asunto: tensión o dato concreto. Sin 'propuesta' ni 'cotización'.\n" +
        "- Apertura: problema del prospecto con número real. No empieces con tu nombre ni con Xending.\n" +
        "- REGLA ABSOLUTA DE VOLUMEN: NUNCA menciones montos, rangos, estimaciones ni aproximaciones de volumen de importación ('ronda los 40-50K USD', 'unos 200K mensuales', 'para un volumen como el tuyo') a menos que el dato venga EXPLÍCITAMENTE del campo 'Volumen (dato confirmado por el cliente)' en el contexto. Si ese campo no aparece, el volumen no existe — no lo inferas del sector, tamaño de empresa ni ninguna otra señal.\n" +
        "- El perfil FX del prospecto ya está confirmado en el CRM — no uses frases condicionales como 'si importas', 'en caso de que tengas exposición', 'relevante si...'. Escribe asumiendo que ya sabes lo que hace la empresa.\n" +
        "- Cuerpo: una sola idea. Dato de mercado + impacto en su operación + lo que puede hacer.\n" +
        "- Objeción: una sola, la más relevante para su perfil. Respóndela con lógica, no con garantías.\n" +
        "- CTA único: tono consultivo y relacional, no de demo ni de pitch. Invita a platicar las necesidades específicas de la empresa para armar algo a la medida. Ej: '¿Crees que podamos agendar una reunión para platicar tus necesidades y hacerte una propuesta a la medida?' / '¿Te parece si nos reunimos para entender mejor tu operación y armar algo específico para ustedes?'. Evitar frases como '¿Vale la pena que te muestre...?' o '¿Te enseño cómo funciona?'.\n" +
        "- Referencias a terceros: usar tratamiento formal — 'la Srta. Edith', 'el Ing. Martínez', nunca solo el nombre de pila.\n" +
        "- Firma: Fernando Arroyo C. | Xending Global Payments\n" +
        "- Máximo 200 palabras.\n\n" +
        "FILTRO ANTI-IA (aplicar antes de entregar):\n" +
        "Eliminar: frases -ing encadenadas, hedging excesivo ('podría potencialmente'), conclusiones genéricas ('el futuro luce prometedor'), atribuciones vagas ('los expertos señalan'). El texto debe sonar a Fernando pensando en voz alta. Tener una posición. Ser específico sobre el impacto para el importador.\n\n" +
        "Responde SOLO con JSON válido.";
      const fwdLinea = fwd90
        ? "Forwards estimados: 30d=" + fwd30 + " | 60d=" + fwd60 + " | 90d=" + fwd90
        : "";

      const userPrompt = "Genera email de propuesta FX para:\n" +
        "EMPRESA: " + empresa.nombre + (ciudad ? " (" + ciudad + ")" : "") + "\n" +
        "Sector: " + sector + " | Perfil: " + perfilDesc + "\n" +
        (fx_vol && fx_vol !== "no determinado" ? "Volumen (dato confirmado por el cliente): " + fx_vol + "\n" : "") +
        "Contacto: " + cargo + " | Etapa: " + etapa + "\n" +
        (opener && !/\d+[\.,]?\d*\s*(M|K|USD|MXN|millones|mil)/i.test(opener) ? "Opener sugerido: " + opener + "\n" : "") +
        (notas ? "Contexto: " + notas + "\n" : "") +
        (usdMxn ? "Spot USD/MXN: " + usdMxn + "\n" : "") +
        (fwdLinea ? fwdLinea + "\n" : "") +
        "\nObjecion a anticipar segun perfil:\n" +
        "- Importador: ¿Y si el dólar baja después de cubrir?\n" +
        "- Exportador: ¿Y si el peso se deprecia más?\n" +
        "- Mixto: ¿Vale la pena el costo del forward?\n\n" +
        "JSON esperado: {\"asunto\": \"...\", \"cuerpo\": \"...\"}";

      const res = await fetch(BACKEND_URL + "/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(getToken() ? { "Authorization": "Bearer " + getToken() } : {}) },
        body: JSON.stringify({
          model: "claude-haiku-4-5-20251001",
          max_tokens: 700,
          system: systemPrompt,
          messages: [{ role: "user", content: userPrompt }],
        }),
      });
      const data = await res.json();
      const allTxtMsg2 = (data.content||[]).filter(b=>b.type==="text").map(b=>b.text||"").join("\n");
      const textBlock = allTxtMsg2 ? { text: allTxtMsg2 } : null;
      if (textBlock) {
        const raw = textBlock.text.replace(/```json|```/g, "").trim();
        const match = raw.match(/\{[\s\S]*\}/);
        if (match) setPropuesta(JSON.parse(match[0]));
      }
    } catch(e) { console.warn(e); }
    setGenerando(false);
  };

  const copiar = () => {
    if (!propuesta) return;
    navigator.clipboard.writeText("Asunto: " + propuesta.asunto + "\n\n" + propuesta.cuerpo);
    setCopiado(true);
    setTimeout(() => setCopiado(false), 2500);
    // Tracking: propuesta copiada
    apiFetch('/api/tracking/mensaje', { method: 'POST', body: {
      empresa_id: empresa.id, tipo: 'propuesta', canal: 'email',
      etapa: empresa.etapa || 'sin_contactar', objetivo: 'propuesta', accion: 'copiado'
    }}).catch(()=>{});
  };

  return (
    <div className="px-6 py-4 border-t border-white/5">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">📩 Propuesta de cobertura</span>
          {usdMxn && <span className="text-xs text-teal-400 font-medium">USD/MXN {usdMxn}</span>}
        </div>
        <button onClick={() => setAbierto(!abierto)}
          className="text-xs text-gray-300 hover:text-teal-400 transition-colors">
          {abierto ? "Ocultar ▲" : "Generar ▼"}
        </button>
      </div>

      {abierto && (
        <div className="space-y-3">
          <div className="bg-zinc-800/40 rounded-xl px-4 py-3 grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
            <div><span className="text-gray-600">Perfil FX:</span> <span className="text-gray-300">{empresa.analisis?.perfil_fx || "—"}</span></div>
            <div><span className="text-gray-600">Volumen:</span> <span className="text-gray-300">{empresa.analisis?.fx_volumen_estimado || "—"}</span></div>
            <div><span className="text-gray-600">Clase:</span> <span className="text-teal-400 font-bold">{CLASIFICACION_ABC(empresa)?.clase || "—"}</span></div>
            <div><span className="text-gray-600">Etapa:</span> <span className="text-gray-300">{empresa.etapa || "—"}</span></div>
            {usdMxn && (
              <>
                <div><span className="text-gray-600">Spot:</span> <span className="text-white font-mono">{usdMxn}</span></div>
                <div><span className="text-gray-600">Fwd 90d est.:</span> <span className="text-white font-mono">{(parseFloat(usdMxn)+0.15).toFixed(4)}</span></div>
              </>
            )}
          </div>

          <button onClick={generar} disabled={generando}
            className="w-full px-4 py-2.5 text-sm bg-gradient-to-r from-orange-500 to-orange-400 hover:from-orange-400 hover:to-orange-300 disabled:opacity-50 text-black font-bold rounded-xl transition-all shadow-lg shadow-orange-500/20">
            {generando ? "⏳ Generando propuesta..." : "📩 Generar propuesta de cobertura"}
          </button>

          {propuesta && (
            <div className="bg-zinc-800/50 border border-teal-500/20 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-zinc-700/40 bg-teal-500/5">
                <div className="text-xs text-gray-300 mb-0.5">Asunto del correo</div>
                <div className="text-sm font-bold text-white">{propuesta.asunto}</div>
              </div>
              <div className="px-4 py-4">
                <div className="text-xs text-gray-300 mb-2">Cuerpo</div>
                <pre className="text-sm text-zinc-300 whitespace-pre-wrap font-sans leading-relaxed">{propuesta.cuerpo}</pre>
              </div>
              <div className="px-4 py-3 border-t border-zinc-700/40 flex gap-2">
                <button onClick={copiar}
                  className={"flex-1 px-3 py-2 text-xs font-bold rounded-xl transition-all " + (copiado ? "bg-green-500/20 text-green-400 border border-green-500/30" : "bg-teal-500 hover:bg-orange-500 text-black")}>
                  {copiado ? "✅ Copiado — pega en tu correo" : "📋 Copiar asunto + cuerpo"}
                </button>
                <button onClick={generar} disabled={generando}
                  className="px-3 py-2 text-xs border border-zinc-600 hover:bg-zinc-700 text-zinc-400 hover:text-white rounded-xl transition-all">
                  🔄
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function GeneradorEmailIAConContexto({ empresa }) {
  const [interacciones, setInteracciones] = useState([]);
  const [usdMxn, setUsdMxn] = useState(null);

  useEffect(() => {
    if (!empresa?.id) return;
    apiFetch(`/api/interacciones/${empresa.id}`)
      .then(d => setInteracciones(Array.isArray(d) ? d : []))
      .catch(() => {});
    // Intentar obtener tipo de cambio
    fetch("https://open.er-api.com/v6/latest/USD")
      .then(r => r.json())
      .then(d => { if (d.rates?.MXN) setUsdMxn(d.rates.MXN.toFixed(4)); })
      .catch(() => {});
  }, [empresa?.id]);

  return (
    <>
      <GeneradorEmailIA empresa={empresa} interacciones={interacciones} usdMxn={usdMxn} />
      <GeneradorPropuesta empresa={empresa} interacciones={interacciones} usdMxn={usdMxn} />
    </>
  );
}

// ─────────────────────────────────────────────
// VIEW: CRM (Módulo 1)
// ─────────────────────────────────────────────
function VolumenEditable({ valor, empresaId, analisis, onGuardado }) {
  const [editando, setEditando] = useState(false);
  const [val, setVal] = useState(valor || "");
  const guardar = async () => {
    const nuevoVol = val.trim() || null;
    await apiFetch(`/api/empresas/${empresaId}`, { method: "PUT", body: { analisis: { ...analisis, fx_volumen_estimado: nuevoVol } } });
    onGuardado(nuevoVol);
    setEditando(false);
  };
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs text-gray-300">Volumen estimado:</span>
      {editando ? (
        <>
          <input autoFocus value={val} onChange={e=>setVal(e.target.value)}
            className="text-xs bg-zinc-700 text-white rounded px-2 py-1 border border-zinc-600 outline-none w-40"
            placeholder="ej. 500K-1M USD/mes"
            onKeyDown={e=>{ if(e.key==="Enter") guardar(); if(e.key==="Escape") setEditando(false); }}
          />
          <button onClick={guardar} className="text-xs text-green-400 hover:text-green-300 font-bold">✓</button>
          <button onClick={()=>setEditando(false)} className="text-xs text-gray-300 hover:text-white">✕</button>
        </>
      ) : (
        <>
          {valor
            ? <span className="text-xs font-semibold" style={{color:"#C9A337"}}>{valor}</span>
            : <span className="text-xs text-gray-300 italic">sin dato</span>
          }
          <button onClick={()=>{ setVal(valor||""); setEditando(true); }} className="text-xs text-gray-300 hover:text-teal-400 ml-1">✏️</button>
        </>
      )}
    </div>
  );
}

function SesionAnalisis() {
  const hoy = new Date().toISOString().split("T")[0];
  const [fecha, setFecha] = useState(hoy);
  const [origen, setOrigen] = useState("todos");
  const [sesiones, setSesiones] = useState([]);
  const [loading, setLoading] = useState(false);

  const cargar = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ fecha });
      if (origen !== "todos") params.append("origen", origen);
      const data = await apiFetch(`/api/sesiones-analisis?${params}`);
      setSesiones(Array.isArray(data) ? data : []);
    } catch(e) { console.warn(e); }
    setLoading(false);
  }, [fecha, origen]);

  useEffect(() => { cargar(); }, [cargar]);

  const fmtHora = (iso) => new Date(iso).toLocaleString("es-MX", {
    hour: "2-digit", minute: "2-digit", hour12: true
  });

  const nivelColor = { alto: "#22c55e", medio: "#0891b2", bajo: "#ef4444" };
  const origenCfg = {
    crm:   { label: "CRM",   color: "#378ADD", bg: "rgba(55,138,221,0.12)"  },
    immex: { label: "IMMEX", color: "#7F77DD", bg: "rgba(127,119,221,0.12)" },
  };

  return (
    <div className="rounded-2xl border border-white/5 overflow-hidden" style={{background:"#1e2433"}}>
      <div className="px-5 py-4 border-b border-white/5">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h2 className="text-sm font-semibold text-white">🔬 Sesión de análisis</h2>
            <p className="text-xs text-gray-300 mt-0.5">{sesiones.length} empresa{sesiones.length !== 1 ? "s" : ""} analizadas</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <input type="date" value={fecha} onChange={e => setFecha(e.target.value)}
              className="text-xs border border-white/10 text-zinc-300 rounded-lg px-2 py-1.5 outline-none focus:border-teal-500 transition-colors" style={{background:"#1e2433"}} />
            <select value={origen} onChange={e => setOrigen(e.target.value)}
              className="text-xs border border-white/10 text-zinc-300 rounded-lg px-2 py-1.5 outline-none focus:border-teal-500 transition-colors" style={{background:"#1e2433"}}>
              <option value="todos">Todos</option>
              <option value="crm">CRM</option>
              <option value="immex">IMMEX</option>
            </select>
            <button onClick={cargar} className="text-zinc-500 hover:text-teal-400 transition-colors text-sm">↻</button>
          </div>
        </div>
      </div>
      {loading ? (
        <div className="px-5 py-6 text-center text-zinc-600 text-sm">Cargando...</div>
      ) : sesiones.length === 0 ? (
        <div className="px-5 py-8 text-center">
          <div className="text-2xl mb-2">🔍</div>
          <div className="text-zinc-500 text-sm">Sin análisis registrados para esta fecha</div>
        </div>
      ) : (
        <div className="divide-y divide-zinc-800/50 max-h-96 overflow-y-auto">
          {sesiones.map((s, i) => {
            const oc = origenCfg[s.origen] || origenCfg.crm;
            return (
              <div key={i} className="flex items-center gap-3 px-5 py-3 hover:bg-teal-50/60 transition-colors">
                <span className="text-xs text-gray-300 w-16 shrink-0">{fmtHora(s.created_at)}</span>
                <span className="text-xs font-medium px-2 py-0.5 rounded-md shrink-0"
                  style={{background: oc.bg, color: oc.color}}>{oc.label}</span>
                <span className="text-sm text-zinc-200 flex-1 truncate">{s.empresa_nombre}</span>
                {s.perfil_fx && <span className="text-xs text-gray-300 shrink-0 hidden sm:block">{s.perfil_fx}</span>}
                {s.fx_nivel && <span className="text-xs font-medium shrink-0" style={{color: nivelColor[s.fx_nivel] || "#888"}}>{s.fx_nivel}</span>}
                {s.score !== null && (
                  <span className="text-xs font-bold w-8 text-right shrink-0"
                    style={{color: s.score>=65?"#22c55e":s.score>=35?"#0891b2":"#ef4444"}}>{s.score}</span>
                )}
                <span className={`text-xs px-2 py-0.5 rounded-md shrink-0 ${s.guardado_crm?"text-green-400 bg-green-500/10":"text-zinc-600 bg-white/5"}`}>
                  {s.guardado_crm ? "✓ CRM" : "sin guardar"}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function CRMView({ empresas, setEmpresas, onAbrirIA, empresaInicial, onClearEmpresaInicial }) {
  const [busq, setBusq] = useState("");
  const [filtroE, setFiltroE] = useState("todos");
  const [filtroV, setFiltroV] = useState("todos");
  const [filtroSector, setFiltroSector] = useState("todos");
  const [filtroEstado, setFiltroEstado] = useState("todos");
  const [filtroClase, setFiltroClase] = useState("todos");
  const [modal, setModal] = useState(null);
  const [sel, setSel] = useState(new Set());
  const [vistaK, setVistaK] = useState(false);
  const [lote, setLote] = useState(null);
  const [modalInforme, setModalInforme] = useState(null);
  const [modalDuplicados, setModalDuplicados] = useState(false);
  const [gruposDuplicados, setGruposDuplicados] = useState([]);
  const fileRef = useRef();
  const loteRef = useRef(false);

  // ── Detección de duplicados ──
  const detectarDuplicados = () => {
    // Normalizar nombre: quitar SA DE CV, S DE RL, espacios extras, puntuación
    const normalizar = (nombre) => (nombre || "")
      .toUpperCase()
      .replace(/\b(SA DE CV|S DE RL DE CV|S DE RL|SAB DE CV|SAPI DE CV|SC|AC|IAP|SPR DE RL)\b/g, "")
      .replace(/[.,'"]/g, "")
      .replace(/\s+/g, " ")
      .trim();

    // Similitud simple: % de palabras en común
    const similitud = (a, b) => {
      const wa = new Set(normalizar(a).split(" ").filter(w => w.length > 2));
      const wb = new Set(normalizar(b).split(" ").filter(w => w.length > 2));
      if (wa.size === 0 || wb.size === 0) return 0;
      const comunes = [...wa].filter(w => wb.has(w)).length;
      return comunes / Math.max(wa.size, wb.size);
    };

    const grupos = [];
    const visitados = new Set();

    for (let i = 0; i < empresas.length; i++) {
      if (visitados.has(empresas[i].id)) continue;
      const grupo = [empresas[i]];
      for (let j = i + 1; j < empresas.length; j++) {
        if (visitados.has(empresas[j].id)) continue;
        const sim = similitud(empresas[i].nombre, empresas[j].nombre);
        if (sim >= 0.6) {
          grupo.push(empresas[j]);
          visitados.add(empresas[j].id);
        }
      }
      if (grupo.length > 1) {
        visitados.add(empresas[i].id);
        grupos.push(grupo);
      }
    }

    setGruposDuplicados(grupos);
    setModalDuplicados(true);
  };

  // Abrir historial de empresa que viene desde el Dashboard
  useEffect(() => {
    if (empresaInicial) {
      setModal({ ...empresaInicial, _defaultTab: "historial" });
      onClearEmpresaInicial?.();
    }
  }, [empresaInicial]);

  // Sectores y estados únicos de las empresas CRM
  const sectoresUnicos = useMemo(() => [...new Set(empresas.map(e => e.sector).filter(Boolean))].sort(), [empresas]);
  const estadosUnicos  = useMemo(() => [...new Set(empresas.map(e => e.estado).filter(Boolean))].sort(), [empresas]);

  const filtradas = useMemo(() => empresas.filter(e => {
    const q = busq.toLowerCase();
    const clase = filtroClase !== "todos" ? CLASIFICACION_ABC(e)?.clase : null;
    return (!q || e.nombre?.toLowerCase().includes(q) || e.contacto?.toLowerCase().includes(q) || e.sector?.toLowerCase().includes(q))
      && (filtroE === "todos" || e.estatus === filtroE)
      && (filtroV === "todos" || (filtroV === "si" ? e.veritrade : !e.veritrade))
      && (filtroSector === "todos" || e.sector === filtroSector)
      && (filtroEstado === "todos" || e.estado === filtroEstado)
      && (filtroClase === "todos" || clase === filtroClase);
  }), [empresas, busq, filtroE, filtroV, filtroSector, filtroEstado, filtroClase]);

  const guardar = f => {
    if (f.id && empresas.find(e=>e.id===f.id)) {
      const original = empresas.find(e=>e.id===f.id);
      // Registrar cambios en campos clave
      const camposClave = ['estatus', 'etapa', 'score'];
      camposClave.forEach(campo => {
        if (original[campo] !== f[campo] && f[campo] != null) {
          registrarCambio(f.id, campo, original[campo], f[campo]);
        }
      });
      setEmpresas(p=>p.map(e=>e.id===f.id?f:e));
    } else {
      setEmpresas(p=>[...p, {...f, id:Date.now()}]);
    }
    setModal(null);
  };

  const eliminar = ids => { setEmpresas(p=>p.filter(e=>!ids.has(e.id))); setSel(new Set()); };

  // Estado para modal de preview CSV
  const [csvPreview, setCsvPreview] = useState(null);
  // { nuevas: [], duplicadas: [], seleccion: Set<idx> }

  const importar = e => {
    const file = e.target.files[0]; if (!file) return;
    const r = new FileReader();
    r.onload = ev => {
      const parsed = parseCsv(ev.target.result);
      if (!parsed.length) { alert("No se encontraron empresas válidas en el CSV"); return; }
      // Detectar duplicados por nombre normalizado
      const normalizar = n => n?.toLowerCase().replace(/[^a-z0-9]/g, "") || "";
      const existentes = new Set(empresas.map(e => normalizar(e.nombre)));
      const nuevas = [], duplicadas = [];
      parsed.forEach((emp, idx) => {
        if (existentes.has(normalizar(emp.nombre))) duplicadas.push({ ...emp, _idx: idx });
        else nuevas.push({ ...emp, _idx: idx });
      });
      // Preseleccionar solo las nuevas
      const seleccion = new Set(nuevas.map(e => e._idx));
      setCsvPreview({ todas: parsed, nuevas, duplicadas, seleccion });
    };
    r.readAsText(file);
    e.target.value = "";
  };

  const confirmarImportCSV = async () => {
    if (!csvPreview) return;
    const seleccionadas = csvPreview.todas.filter(e => csvPreview.seleccion.has(e._idx))
      .map(({ _idx, ...emp }) => emp); // quitar _idx antes de enviar
    if (!seleccionadas.length) { setCsvPreview(null); return; }
    try {
      const r = await apiFetch("/api/empresas/bulk", { method: "POST", body: { empresas: seleccionadas } });
      const importadas = Array.isArray(r) ? r : [];
      setEmpresas(p => [...p, ...importadas]);
      showToast("✅ " + importadas.length + " empresas importadas correctamente");
    } catch(e) { alert("Error al importar: " + e.message); }
    setCsvPreview(null);
  };

  const exportar = async () => {
    // Importar SheetJS dinámicamente
    const XLSX = await import("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/xlsx.mjs");

    const filas = empresas.map(e => {
      const clase = CLASIFICACION_ABC(e);
      const fx = e.analisis?.perfil_fx || e.perfil_fx || "";
      const fxNivel = e.analisis?.fx_nivel || "";
      const fxProb = e.analisis?.fx_probabilidad ?? "";
      const fxVol = e.analisis?.fx_volumen_estimado || "";
      return {
        "Empresa":          e.nombre || "",
        "Contacto":         e.contacto || "",
        "Teléfono":         e.telefono || "",
        "Correo":           e.correo || "",
        "Sector":           e.sector || "",
        "Estado":           e.estado || "",
        "Estatus CRM":      e.estatus || "",
        "Score IA":         e.score ?? "",
        "Clase":            clase ? clase.clase : "",
        "Perfil FX":        fx ? fx.charAt(0).toUpperCase() + fx.slice(1) : "",
        "Nivel FX":         fxNivel ? fxNivel.charAt(0).toUpperCase() + fxNivel.slice(1) : "",
        "Prob. FX (%)":     fxProb,
        "Vol. Estimado FX": fxVol,
        "Veritrade":        e.veritrade ? "Sí" : "No",
        "Sitio Web":        e.website || e.analisis?.website || "",
        "Notas":            e.notas || "",
        "Fecha registro":   e.fecha || "",
      };
    });

    const ws = XLSX.utils.json_to_sheet(filas);

    // Ancho de columnas
    ws["!cols"] = [
      {wch:40},{wch:22},{wch:16},{wch:28},{wch:16},{wch:18},
      {wch:14},{wch:9},{wch:8},{wch:10},{wch:10},{wch:13},
      {wch:22},{wch:10},{wch:30},{wch:35},{wch:14}
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Prospectos");

    // Hoja resumen
    const resumen = [
      { "Resumen": "Total empresas",   "Valor": empresas.length },
      { "Resumen": "Clase A",          "Valor": empresas.filter(e=>CLASIFICACION_ABC(e)?.clase==="A").length },
      { "Resumen": "Clase B",          "Valor": empresas.filter(e=>CLASIFICACION_ABC(e)?.clase==="B").length },
      { "Resumen": "Clase C",          "Valor": empresas.filter(e=>CLASIFICACION_ABC(e)?.clase==="C").length },
      { "Resumen": "FX Inbound",       "Valor": empresas.filter(e=>e.analisis?.perfil_fx==="inbound").length },
      { "Resumen": "FX Outbound",      "Valor": empresas.filter(e=>e.analisis?.perfil_fx==="outbound").length },
      { "Resumen": "FX Mixto",         "Valor": empresas.filter(e=>e.analisis?.perfil_fx==="mixto").length },
      { "Resumen": "Prospectos calientes", "Valor": empresas.filter(e=>e.estatus==="caliente").length },
      { "Resumen": "Con score IA",     "Valor": empresas.filter(e=>e.score!==null).length },
      { "Resumen": "Score promedio",   "Valor": empresas.filter(e=>e.score!==null).length
          ? Math.round(empresas.filter(e=>e.score!==null).reduce((a,e)=>a+e.score,0)/empresas.filter(e=>e.score!==null).length)
          : "—" },
      { "Resumen": "Exportado",        "Valor": new Date().toLocaleDateString("es-MX") },
    ];
    const wsRes = XLSX.utils.json_to_sheet(resumen);
    wsRes["!cols"] = [{wch:25},{wch:12}];
    XLSX.utils.book_append_sheet(wb, wsRes, "Resumen");

    XLSX.writeFile(wb, `Agata_Prospectos_${new Date().toISOString().split("T")[0]}.xlsx`);
  };

  const analizarLote = async () => {
    const pendientes = [...sel].map(id => empresas.find(e => e.id === id)).filter(e => e && e.score === null);
    if (pendientes.length === 0) { alert("Todas las empresas seleccionadas ya tienen score. Selecciona empresas sin analizar."); return; }
    loteRef.current = true;
    setLote({ total: pendientes.length, actual: 0, completados: 0, errores: 0, corriendo: true, nombreActual: "" });
    setSel(new Set());

    for (let i = 0; i < pendientes.length; i++) {
      if (!loteRef.current) break;
      const emp = pendientes[i];
      setLote(p => ({ ...p, actual: i + 1, nombreActual: emp.nombre }));

      let intentos = 0;
      let exito = false;
      while (intentos < 2 && !exito) {
        try {
          if (intentos > 0) await new Promise(r => setTimeout(r, 6000)); // espera extra en reintento
          const data = await analizarEmpresaIA(emp.nombre);
          setEmpresas(prev => prev.map(e => e.id === emp.id ? {
            ...e,
            score: data.score,
            estatus: data.estatus_sugerido || e.estatus,
            sector: (data.sectores && data.sectores[0]) ? data.sectores[0] : (e.sector || "Otro"),
            notas: e.notas || data.resumen || "",
            contacto: e.contacto || data.cargo_objetivo || "",
            analisis: {
              señales: data.señales,
              indicios_positivos: data.indicios_positivos,
              indicios_negativos: data.indicios_negativos,
              opener: data.opener,
              recomendacion: data.recomendacion,
              paises: data.paises,
              sectores: data.sectores,
              cargo_objetivo: data.cargo_objetivo,
              resumen: data.resumen,
              score: data.score,
              perfil_fx: data.perfil_fx,
              fx_nivel: data.fx_nivel,
              fx_probabilidad: data.fx_probabilidad,
              fx_justificacion: data.fx_justificacion,
              fx_volumen_estimado: data.fx_volumen_estimado,
            }
          } : e));
          setLote(p => ({ ...p, completados: p.completados + 1,
            resultados: [...(p.resultados||[]), { nombre: emp.nombre, estatus: data.estatus_sugerido||"frio", score: data.score }]
          }));
          exito = true;
        } catch {
          intentos++;
          if (intentos >= 2) setLote(p => ({ ...p, errores: p.errores + 1 }));
        }
      }
      // Pausa interrompible entre análisis para respetar rate limit
      if (i < pendientes.length - 1) {
        for (let t = 0; t < 25; t++) {
          if (!loteRef.current) break;
          await new Promise(r => setTimeout(r, 200));
        }
      }
    }
    loteRef.current = false;
    setLote(p => ({ ...p, corriendo: false }));
  };

  const detenerLote = () => { loteRef.current = false; };

  const kanbanCols = ["caliente","frio","contactado","descartado"];

  return (
    <div className="space-y-5">
      <input ref={fileRef} type="file" accept=".csv" className="hidden" onChange={importar}/>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-black text-white tracking-tight">CRM</h1>
          <p className="text-zinc-500 text-sm mt-0.5">{empresas.length} empresas registradas</p>
        </div>
        <div className="flex gap-2">
          <button onClick={()=>fileRef.current.click()} className="px-3 py-2 text-xs border border-zinc-700 hover:bg-zinc-800 rounded-xl text-zinc-400 hover:text-white transition-all">↑ CSV</button>
          <button onClick={exportar} className="px-3 py-2 text-xs border border-zinc-700 hover:bg-zinc-800 rounded-xl text-zinc-400 hover:text-white transition-all">↓ Excel</button>
          <button onClick={detectarDuplicados} className="px-3 py-2 text-xs border border-zinc-700 hover:bg-zinc-800 rounded-xl text-zinc-400 hover:text-teal-400 transition-all" title="Detectar empresas duplicadas">🔍 Duplicados</button>
          <button onClick={()=>setModal("nueva")} className="px-4 py-2 text-xs bg-teal-500 hover:bg-orange-500 text-black font-bold rounded-xl transition-all">+ Nueva</button>
        </div>
      </div>

      <div className="flex flex-wrap gap-3">
        <input value={busq} onChange={e=>setBusq(e.target.value)} placeholder="Buscar empresa, contacto, sector..."
          className="flex-1 min-w-48 border border-white/5 rounded-xl px-3 py-2 text-sm text-white placeholder-zinc-600 focus:outline-none focus:border-teal-500"/>
        <select value={filtroE} onChange={e=>setFiltroE(e.target.value)} className="border border-white/5 rounded-xl px-3 py-2 text-sm text-zinc-300 focus:outline-none">
          <option value="todos">Todos los estatus</option>
          {Object.entries(ESTATUS_CFG).map(([k,v])=><option key={k} value={k}>{v.emoji} {v.label}</option>)}
        </select>
        {sectoresUnicos.length > 0 && (
          <select value={filtroSector} onChange={e=>setFiltroSector(e.target.value)} className="border border-white/5 rounded-xl px-3 py-2 text-sm text-zinc-300 focus:outline-none">
            <option value="todos">Todos los sectores</option>
            {sectoresUnicos.map(s=><option key={s} value={s}>{s}</option>)}
          </select>
        )}
        {estadosUnicos.length > 0 && (
          <select value={filtroEstado} onChange={e=>setFiltroEstado(e.target.value)} className="border border-white/5 rounded-xl px-3 py-2 text-sm text-zinc-300 focus:outline-none">
            <option value="todos">Todos los estados</option>
            {estadosUnicos.map(s=><option key={s} value={s}>{s}</option>)}
          </select>
        )}
        <select value={filtroV} onChange={e=>setFiltroV(e.target.value)} className="border border-white/5 rounded-xl px-3 py-2 text-sm text-zinc-300 focus:outline-none">
          <option value="todos">Veritrade: todos</option>
          <option value="si">✅ Verificados</option>
          <option value="no">⬜ Sin verificar</option>
        </select>
        <select value={filtroClase} onChange={e=>setFiltroClase(e.target.value)} className="border border-white/5 rounded-xl px-3 py-2 text-sm text-zinc-300 focus:outline-none">
          <option value="todos">Clase: todas</option>
          <option value="A">⭐ Clase A</option>
          <option value="B">🔶 Clase B</option>
          <option value="C">🔹 Clase C</option>
        </select>
        <div className="flex border border-zinc-800 rounded-xl overflow-hidden">
          <button onClick={()=>setVistaK(false)} className={`px-3 py-2 text-xs transition-colors ${!vistaK?"bg-zinc-700 text-white":"bg-zinc-900 text-gray-600"}`}>Tabla</button>
          <button onClick={()=>setVistaK(true)} className={`px-3 py-2 text-xs transition-colors ${vistaK?"bg-zinc-700 text-white":"bg-zinc-900 text-gray-600"}`}>Kanban</button>
        </div>
      </div>

      {sel.size > 0 && (
        <div className="flex items-center gap-3 bg-teal-500/10 border border-teal-500/30 rounded-xl px-4 py-2.5">
          <span className="text-sm text-teal-300">{sel.size} seleccionadas</span>
          <button
            onClick={analizarLote}
            disabled={lote?.corriendo}
            className="text-sm font-semibold text-teal-400 hover:text-teal-300 disabled:opacity-40 flex items-center gap-1.5">
            🤖 Analizar con IA ({empresas.filter(e=>sel.has(e.id)&&e.score===null).length} sin score)
          </button>
          <button onClick={()=>eliminar(sel)} className="text-sm text-red-400 hover:text-red-300">Eliminar</button>
          <button onClick={()=>setSel(new Set())} className="text-sm text-gray-300 ml-auto">Cancelar</button>
        </div>
      )}

      {!vistaK ? (
        <div className="rounded-2xl border border-white/5 overflow-hidden" style={{background:"#1e2433"}}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-800/60 text-zinc-500 text-xs uppercase tracking-wider bg-black/20">
                  <th className="px-4 py-3 text-left w-8">
                    <input type="checkbox" className="accent-teal-500"
                      checked={sel.size===filtradas.length&&filtradas.length>0}
                      onChange={()=>setSel(sel.size===filtradas.length?new Set():new Set(filtradas.map(e=>e.id)))}/>
                  </th>
                  <th className="px-4 py-3 text-left">Empresa</th>
                  <th className="px-4 py-3 text-left hidden md:table-cell">Contacto</th>
                  <th className="px-4 py-3 text-left hidden lg:table-cell">Sector</th>
                  <th className="px-4 py-3 text-left hidden xl:table-cell">Estado</th>
                  <th className="px-4 py-3 text-left">Estatus</th>
                  <th className="px-4 py-3 text-left hidden sm:table-cell">Score</th>
                  <th className="px-4 py-3 text-left hidden md:table-cell">Clase</th>
                  <th className="px-4 py-3 text-left">Links</th>
                  <th className="px-4 py-3 text-right">Acc.</th>
                </tr>
              </thead>
              <tbody>
                {filtradas.length===0 && <tr><td colSpan={10} className="text-center py-12 text-zinc-700">Sin resultados</td></tr>}
                {filtradas.map(e=>(
                  <tr key={e.id} className="border-b border-zinc-800/40 hover:bg-zinc-800/25 transition-colors group">
                    <td className="px-4 py-3"><input type="checkbox" className="accent-teal-500" checked={sel.has(e.id)} onChange={()=>{const n=new Set(sel);n.has(e.id)?n.delete(e.id):n.add(e.id);setSel(n);}}/></td>
                    <td className="px-4 py-3">
                      <div className={`font-medium text-sm ${e.score!==null?"text-teal-400 hover:text-teal-300 cursor-pointer":"text-white"}`}
                        onClick={()=>e.score!==null&&setModalInforme(e)}>{e.nombre}{e.analisis?.oportunidad_lemad && <span className="ml-1.5 text-xs" title="Oportunidad Lemad Capital — USD dentro de México">💵</span>}</div>
                      <div className="text-xs text-gray-300">{e.telefono}</div>
                      {e.notas&&<div className="text-xs text-gray-400 italic truncate max-w-xs">{e.notas}</div>}
                    </td>
                    <td className="px-4 py-3 hidden md:table-cell text-zinc-500 text-sm">{e.contacto||"—"}</td>
                    <td className="px-4 py-3 hidden lg:table-cell text-zinc-600 text-xs">{e.sector}</td>
                    <td className="px-4 py-3 hidden xl:table-cell text-zinc-600 text-xs">{e.estado||"—"}</td>
                    <td className="px-4 py-3"><EstatusBadge estatus={e.estatus}/></td>
                    <td className="px-4 py-3 hidden sm:table-cell">
                      {e.score!==null ? (
                        <button onClick={()=>setModalInforme(e)} className="hover:scale-110 transition-transform">
                          <ScorePill score={e.score}/>
                        </button>
                      ) : (
                        <span className="text-xs text-gray-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 hidden md:table-cell">
                      <ClasificacionBadge empresa={e} />
                    </td>
                    <td className="px-4 py-3"><LinkBtns nombre={e.nombre}/></td>
                    <td className="px-4 py-3 text-right flex gap-2 justify-end">
                      {e.score!==null&&<button onClick={()=>setModalInforme(e)} className="text-xs text-gray-300 hover:text-teal-400 opacity-0 group-hover:opacity-100 transition-all">📋 Informe</button>}
                      <button onClick={()=>setModal(e)} className="text-xs text-gray-300 hover:text-teal-400 opacity-0 group-hover:opacity-100 transition-all">Editar</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="px-4 py-3 border-t border-zinc-800 text-xs text-gray-400">{filtradas.length} de {empresas.length} empresas</div>
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {kanbanCols.map(col=>{
            const items = filtradas.filter(e=>e.estatus===col);
            const cfg = ESTATUS_CFG[col];
            return (
              <div key={col} className="rounded-2xl border border-white/5 overflow-hidden" style={{background:"#1e2433"}}>
                <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between">
                  <span className="text-xs font-semibold" style={{color:cfg.text}}>{cfg.emoji} {cfg.label}</span>
                  <span className="text-xs text-gray-400 bg-zinc-800 px-1.5 py-0.5 rounded">{items.length}</span>
                </div>
                <div className="p-3 space-y-2 min-h-24 max-h-[55vh] overflow-y-auto">
                  {items.map(e=>(
                    <div key={e.id} onClick={()=>setModal(e)} className="border border-white/5 rounded-xl p-3 cursor-pointer transition-all group hover:border-white/10" style={{background:"#1e2433"}}>
                      <div className={`text-xs font-semibold leading-snug ${e.score!==null?"text-[#0891b2]":"text-white"}`}>{e.nombre}</div>
                      {e.contacto&&<div className="text-xs text-gray-300 mt-0.5">{e.contacto}</div>}
                      <div className="flex items-center gap-2 mt-2">
                        {e.score!==null&&<ScorePill score={e.score}/>}
                        {e.veritrade&&<span className="text-xs text-emerald-600">✅</span>}
                      </div>
                    </div>
                  ))}
                  {items.length===0&&<div className="text-xs text-zinc-800 text-center py-6">Vacío</div>}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {modal&&<ModalEmpresa empresa={modal==="nueva"?null:modal} onClose={()=>setModal(null)} onSave={guardar} defaultTab={modal?._defaultTab||undefined}/>}

      {/* Modal Duplicados */}
      {/* ── Modal Preview CSV Import ── */}
      {csvPreview && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={()=>setCsvPreview(null)}>
          <div className="bg-zinc-900 border border-zinc-700/60 rounded-2xl w-full max-w-2xl max-h-[85vh] flex flex-col shadow-2xl" onClick={e=>e.stopPropagation()}>
            {/* Header */}
            <div className="px-6 py-4 border-b border-zinc-800 flex items-center justify-between">
              <div>
                <div className="text-white font-bold text-lg">Importar CSV</div>
                <div className="text-zinc-500 text-xs mt-0.5">
                  {csvPreview.nuevas.length} nuevas · {csvPreview.duplicadas.length} duplicadas · {csvPreview.seleccion.size} seleccionadas
                </div>
              </div>
              <button onClick={()=>setCsvPreview(null)} className="text-zinc-500 hover:text-white text-xl">×</button>
            </div>

            {/* Tabs resumen */}
            <div className="px-6 py-3 border-b border-zinc-800 flex gap-4 text-xs">
              <span className="text-green-400 font-medium">✅ {csvPreview.nuevas.length} nuevas</span>
              {csvPreview.duplicadas.length > 0 && (
                <span className="text-teal-400 font-medium">⚠️ {csvPreview.duplicadas.length} ya existen en CRM</span>
              )}
              <button onClick={() => setCsvPreview(p => ({ ...p, seleccion: new Set(p.todas.map(e => e._idx)) }))}
                className="ml-auto text-zinc-500 hover:text-teal-400 transition-colors">Seleccionar todo</button>
              <button onClick={() => setCsvPreview(p => ({ ...p, seleccion: new Set(p.nuevas.map(e => e._idx)) }))}
                className="text-zinc-500 hover:text-teal-400 transition-colors">Solo nuevas</button>
              <button onClick={() => setCsvPreview(p => ({ ...p, seleccion: new Set() }))}
                className="text-zinc-500 hover:text-red-400 transition-colors">Deseleccionar todo</button>
            </div>

            {/* Lista */}
            <div className="overflow-y-auto flex-1 px-6 py-3 space-y-1.5">
              {csvPreview.todas.map((emp, i) => {
                const isDup = csvPreview.duplicadas.some(d => d._idx === emp._idx);
                const checked = csvPreview.seleccion.has(emp._idx);
                return (
                  <div key={i} onClick={() => setCsvPreview(p => {
                    const s = new Set(p.seleccion);
                    checked ? s.delete(emp._idx) : s.add(emp._idx);
                    return { ...p, seleccion: s };
                  })} className={"flex items-center gap-3 px-3 py-2 rounded-xl cursor-pointer transition-colors " + (checked ? "bg-zinc-800/80" : "hover:bg-zinc-800/40 opacity-50")}>
                    <div className={"w-4 h-4 rounded border flex items-center justify-center shrink-0 " + (checked ? "bg-teal-500 border-teal-500" : "border-zinc-600")}>
                      {checked && <span className="text-black text-xs font-bold">✓</span>}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-white text-sm font-medium truncate">{emp.nombre}</div>
                      <div className="text-zinc-500 text-xs truncate">{[emp.sector, emp.ciudad, emp.estado].filter(Boolean).join(" · ")}</div>
                    </div>
                    {isDup && <span className="text-xs text-teal-400 bg-teal-500/10 px-2 py-0.5 rounded-lg shrink-0">duplicada</span>}
                  </div>
                );
              })}
            </div>

            {/* Footer */}
            <div className="px-6 py-4 border-t border-zinc-800 flex items-center justify-between gap-3">
              <div className="text-xs text-gray-300">{csvPreview.seleccion.size} empresas serán importadas</div>
              <div className="flex gap-2">
                <button onClick={()=>setCsvPreview(null)} className="px-4 py-2 text-sm text-zinc-400 hover:text-white transition-colors">Cancelar</button>
                <button onClick={confirmarImportCSV} disabled={!csvPreview.seleccion.size}
                  className="px-5 py-2 text-sm bg-teal-500 hover:bg-orange-500 disabled:opacity-40 text-black font-bold rounded-xl transition-all">
                  Importar {csvPreview.seleccion.size} empresas
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {modalDuplicados && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={()=>setModalDuplicados(false)}>
          <div className="bg-zinc-900 border border-zinc-700 rounded-2xl w-full max-w-2xl max-h-[85vh] flex flex-col" onClick={e=>e.stopPropagation()}>
            <div className="px-6 py-4 border-b border-zinc-800 flex items-center justify-between">
              <div>
                <h2 className="text-white font-bold">🔍 Detección de duplicados</h2>
                <p className="text-zinc-500 text-xs mt-0.5">
                  {gruposDuplicados.length === 0
                    ? "No se encontraron empresas duplicadas"
                    : `${gruposDuplicados.length} grupo${gruposDuplicados.length>1?"s":""} con posibles duplicados`}
                </p>
              </div>
              <button onClick={()=>setModalDuplicados(false)} className="text-zinc-500 hover:text-white text-xl">×</button>
            </div>
            <div className="overflow-y-auto flex-1 p-4 space-y-3">
              {gruposDuplicados.length === 0 ? (
                <div className="text-center py-10">
                  <div className="text-4xl mb-3">✅</div>
                  <div className="text-white font-semibold">Sin duplicados detectados</div>
                  <div className="text-zinc-500 text-sm mt-1">Todas las empresas tienen nombres únicos</div>
                </div>
              ) : gruposDuplicados.map((grupo, gi) => (
                <div key={gi} className="bg-zinc-800/50 border border-zinc-700 rounded-xl overflow-hidden">
                  <div className="px-4 py-2 bg-teal-500/10 border-b border-white/8">
                    <span className="text-xs font-semibold text-teal-400">Grupo {gi+1} — {grupo.length} registros similares</span>
                  </div>
                  <div className="divide-y divide-zinc-700/50">
                    {grupo.map((e, ei) => (
                      <div key={e.id} className="flex items-center gap-3 px-4 py-3">
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium truncate" style={{color:"#5ecbd8"}}>{e.nombre}</div>
                          <div className="text-xs text-gray-300 mt-0.5">
                            {e.sector} · {e.estatus}
                            {e.score !== null && ` · Score: ${e.score}`}
                            {e.estado && ` · ${e.estado}`}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <EstatusBadge estatus={e.estatus}/>
                          {e.score !== null && <ScorePill score={e.score}/>}
                          <button
                            onClick={()=>{ if(confirm(`¿Eliminar "${e.nombre}" del CRM?`)) { setEmpresas(p=>p.filter(em=>em.id!==e.id)); setGruposDuplicados(prev=>prev.map(g=>g.filter(em=>em.id!==e.id)).filter(g=>g.length>1)); } }}
                            className="px-2 py-1 text-xs border border-red-500/30 text-red-400 hover:bg-red-500/10 rounded-lg transition-all">
                            🗑 Eliminar
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <div className="px-6 py-3 border-t border-zinc-800 flex justify-between items-center">
              <span className="text-xs text-gray-300">Revisa cada grupo y elimina el registro menos completo</span>
              <button onClick={()=>setModalDuplicados(false)} className="px-4 py-2 text-sm bg-zinc-800 hover:bg-zinc-700 text-white rounded-xl transition-all">Cerrar</button>
            </div>
          </div>
        </div>
      )}

      {modalInforme && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={()=>setModalInforme(null)}>
          <div className="bg-zinc-900 border border-zinc-700/60 rounded-2xl w-full max-w-2xl max-h-[85vh] overflow-y-auto shadow-2xl shadow-black/60" onClick={e=>e.stopPropagation()}>
            <div className="px-6 py-4 border-b border-zinc-800 flex items-start justify-between sticky top-0 bg-zinc-900 z-10">
              <div>
                <div className="text-xs text-gray-300 uppercase tracking-wider">Análisis IA guardado</div>
                <h2 className="text-white font-bold text-lg mt-0.5">{modalInforme.nombre}</h2>
              </div>
              <button onClick={()=>setModalInforme(null)} className="text-zinc-600 hover:text-white text-xl mt-1">×</button>
            </div>
            <div className="px-6 py-5 space-y-4">
              {/* Score y estatus */}
              <div className="flex items-center gap-3 flex-wrap">
                <ScorePill score={modalInforme.score}/>
                <EstatusBadge estatus={modalInforme.estatus}/>
                <ClasificacionBadge empresa={modalInforme} showDesc={true}/>
                <span className="text-xs text-gray-300">{modalInforme.sector}</span>
                {modalInforme.analisis?.recomendacion && (
                  <span className="text-xs text-teal-400 font-medium">🎯 {modalInforme.analisis.recomendacion}</span>
                )}
              </div>

              {/* Resumen */}
              {modalInforme.notas && (
                <div className="bg-zinc-800/60 rounded-xl p-4">
                  <div className="text-xs text-gray-300 uppercase tracking-wider mb-2">Resumen ejecutivo</div>
                  <p className="text-sm text-zinc-300 leading-relaxed">{modalInforme.notas}</p>
                </div>
              )}

              {/* Señales */}
              {modalInforme.analisis?.señales && (
                <div>
                  <div className="text-xs text-gray-300 uppercase tracking-wider mb-2">Señales de calificación</div>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      ["Operaciones internacionales", modalInforme.analisis.señales.operaciones_internacionales, 35],
                      ["Volumen estimado", modalInforme.analisis.señales.volumen_estimado, 25],
                      ["Sector favorable", modalInforme.analisis.señales.sector_favorable, 20],
                      ["Tamaño empresa", modalInforme.analisis.señales.tamaño_empresa, 20],
                    ].map(([label, val, max]) => val !== undefined && (
                      <div key={label} className="bg-zinc-800/40 rounded-xl p-3">
                        <div className="flex justify-between text-xs mb-1">
                          <span className="text-gray-400">{label}</span>
                          <span className="text-teal-400 font-bold">{val}/{max}</span>
                        </div>
                        <div className="h-1.5 bg-zinc-700 rounded-full overflow-hidden">
                          <div className="h-full bg-teal-500 rounded-full" style={{width:`${(val/max)*100}%`}}/>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Perfil FX */}
              {(modalInforme.analisis?.perfil_fx || modalInforme.analisis?.fx_nivel) && (() => {
                const fx = modalInforme.analisis;
                const perfilCfg = {
                  inbound:  { label: "FX Inbound",  desc: "Recibe ingresos en divisas",    color: "#1D9E75", bg: "rgba(29,158,117,0.12)",  border: "rgba(29,158,117,0.3)",  emoji: "📥" },
                  outbound: { label: "FX Outbound", desc: "Realiza pagos en divisas",       color: "#378ADD", bg: "rgba(55,138,221,0.12)",   border: "rgba(55,138,221,0.3)",  emoji: "📤" },
                  mixto:    { label: "FX Mixto",    desc: "Ingresos y pagos en divisas",    color: "#7F77DD", bg: "rgba(127,119,221,0.12)",  border: "rgba(127,119,221,0.3)", emoji: "🔄" },
                };
                const nivelCfg = {
                  alto:  { color: "#22c55e", label: "Alto"  },
                  medio: { color: "#0891b2", label: "Medio" },
                  bajo:  { color: "#ef4444", label: "Bajo"  },
                };
                const pc = perfilCfg[fx.perfil_fx] || perfilCfg.outbound;
                const nc = nivelCfg[fx.fx_nivel] || nivelCfg.bajo;
                const prob = fx.fx_probabilidad ?? 0;
                return (
                  <div>
                    <div className="text-xs text-gray-300 uppercase tracking-wider mb-2">🌍 Perfil FX</div>
                    <div className="bg-zinc-800/40 rounded-xl p-4 space-y-3">
                      <div className="flex items-center gap-3 flex-wrap">
                        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold"
                          style={{background: pc.bg, borderColor: pc.border, color: pc.color}}>
                          {pc.emoji} {pc.label}
                        </span>
                        <span className="text-xs text-gray-300">{pc.desc}</span>
                        <span className="ml-auto inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-bold"
                          style={{background: nc.color+"18", color: nc.color}}>
                          Volumen {nc.label}
                        </span>
                      </div>
                      <VolumenEditable
                        valor={fx.fx_volumen_estimado}
                        empresaId={modalInforme.id}
                        analisis={modalInforme.analisis}
                        onGuardado={(nuevoVol) => {
                          const analisisActualizado = { ...modalInforme.analisis, fx_volumen_estimado: nuevoVol };
                          setModalInforme(prev => ({ ...prev, analisis: analisisActualizado }));
                          setEmpresas(prev => prev.map(e => e.id === modalInforme.id ? { ...e, analisis: analisisActualizado } : e));
                        }}
                      />
                      <div>
                        <div className="flex justify-between text-xs mb-1">
                          <span className="text-gray-500">Probabilidad de operar con divisas</span>
                          <span className="font-bold" style={{color: prob>=65?"#22c55e":prob>=35?"#0891b2":"#ef4444"}}>{prob}%</span>
                        </div>
                        <div className="h-1.5 bg-zinc-700 rounded-full overflow-hidden">
                          <div className="h-full rounded-full transition-all" style={{width:`${prob}%`, background: prob>=65?"#22c55e":prob>=35?"#0891b2":"#ef4444"}}/>
                        </div>
                      </div>
                      {fx.fx_justificacion && (
                        <p className="text-xs text-zinc-400 leading-relaxed italic">"{fx.fx_justificacion}"</p>
                      )}
                      {/* Insight comercial por tipo */}
                      {fx.perfil_fx && (() => {
                        const insightCfg = {
                          inbound:  { bg: "rgba(29,158,117,0.08)", border: "rgba(29,158,117,0.25)", color: "#1D9E75", icon: "💡", text: "Oportunidad: conversión de divisas a MXN, optimización de tipo de cambio y estrategias de cobertura para ingresos en USD." },
                          outbound: { bg: "rgba(55,138,221,0.08)", border: "rgba(55,138,221,0.25)", color: "#378ADD", icon: "💡", text: "Oportunidad: compra de divisas para pagos internacionales, cobertura de tipo de cambio y optimización de costos de importación." },
                          mixto:    { bg: "rgba(127,119,221,0.08)", border: "rgba(127,119,221,0.25)", color: "#7F77DD", icon: "💡", text: "Oportunidad doble: gestión de exposición cambiaria bilateral, cobertura de pagos e ingresos en divisas simultáneamente." },
                        };
                        const ic = insightCfg[fx.perfil_fx];
                        if (!ic) return null;
                        return (
                          <div className="rounded-lg border px-3 py-2.5" style={{background: ic.bg, borderColor: ic.border}}>
                            <span className="text-xs font-semibold" style={{color: ic.color}}>{ic.icon} Insight comercial: </span>
                            <span className="text-xs" style={{color: ic.color}}>{ic.text}</span>
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                );
              })()}

              {/* Positivos y Negativos */}
              {(modalInforme.analisis?.indicios_positivos?.length > 0 || modalInforme.analisis?.indicios_negativos?.length > 0) && (
                <div className="grid grid-cols-2 gap-3">
                  {modalInforme.analisis?.indicios_positivos?.length > 0 && (
                    <div>
                      <div className="text-xs text-green-400 uppercase tracking-wider mb-2">✅ Positivos</div>
                      <div className="space-y-1.5">
                        {modalInforme.analisis.indicios_positivos.map((p,i)=>(
                          <div key={i} className="bg-green-500/10 border border-green-500/20 rounded-lg px-3 py-2 text-xs text-green-300">{p}</div>
                        ))}
                      </div>
                    </div>
                  )}
                  {modalInforme.analisis?.indicios_negativos?.length > 0 && (
                    <div>
                      <div className="text-xs text-red-400 uppercase tracking-wider mb-2">⚠️ Negativos</div>
                      <div className="space-y-1.5">
                        {modalInforme.analisis.indicios_negativos.map((n,i)=>(
                          <div key={i} className="bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2 text-xs text-red-300">{n}</div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Badge señal de crecimiento */}
          {modalInforme.analisis?.señal_crecimiento && (
            <div className="px-3 py-2 rounded-xl border flex items-center gap-2" style={{background:"rgba(34,197,94,0.08)",borderColor:"rgba(34,197,94,0.25)"}}>
              <span className="text-sm">📈</span>
              <span className="text-xs text-green-400 font-medium">Señal de crecimiento reciente verificada</span>
            </div>
          )}
          {/* Badge oportunidad Lemad */}
          {modalInforme.analisis?.oportunidad_lemad && (
            <div className="px-3 py-2 rounded-xl border flex items-center gap-2" style={{background:"rgba(8,145,178,0.08)",borderColor:"rgba(8,145,178,0.3)"}}>
              <span className="text-sm">💵</span>
              <span className="text-xs font-medium" style={{color:"#22d3ee"}}>Lemad Capital: {modalInforme.analisis?.lemad_justificacion || "Maneja USD dentro de México — candidato a préstamo FX / cambio de divisas"}</span>
            </div>
          )}
          {/* Badge exposición commodities */}
          {modalInforme.analisis?.expone_commodities && (
            <div className="px-3 py-2 rounded-xl border flex items-center gap-2" style={{background:"rgba(234,88,12,0.08)",borderColor:"rgba(234,88,12,0.3)"}}>
              <span className="text-sm">🌾</span>
              <span className="text-xs font-medium" style={{color:"#fb923c"}}>Commodities: {modalInforme.analisis?.commodities_detalle || "Expuesta a materias primas dolarizadas — candidata a cobertura FX"}</span>
            </div>
          )}
          {/* Estrategia de contacto */}
              {(modalInforme.analisis?.cargo_objetivo || modalInforme.analisis?.opener) && (
                <div>
                  <div className="text-xs text-gray-300 uppercase tracking-wider mb-2">🎯 Estrategia de contacto</div>
                  <div className="grid grid-cols-2 gap-3">
                    {modalInforme.analisis?.cargo_objetivo && (
                      <div className="bg-zinc-800/60 rounded-xl p-3">
                        <div className="text-xs text-gray-300 mb-1">Cargo objetivo</div>
                        <div className="text-sm text-white font-bold">{modalInforme.analisis.cargo_objetivo}</div>
                      </div>
                    )}
                    {modalInforme.analisis?.opener && (
                      <div className="bg-zinc-800/60 rounded-xl p-3">
                        <div className="text-xs text-gray-300 mb-1">Apertura sugerida</div>
                        <div className="text-xs text-zinc-300 italic leading-relaxed">"{modalInforme.analisis.opener}"</div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Info de contacto */}
              {(modalInforme.telefono || modalInforme.correo) && (
                <div className="grid grid-cols-2 gap-3">
                  {modalInforme.telefono && (
                    <div className="bg-zinc-800/60 rounded-xl p-3">
                      <div className="text-xs text-gray-300 mb-1">Teléfono</div>
                      <div className="text-sm text-white">{modalInforme.telefono}</div>
                    </div>
                  )}
                  {modalInforme.correo && (
                    <div className="bg-zinc-800/60 rounded-xl p-3">
                      <div className="text-xs text-gray-300 mb-1">Correo</div>
                      <div className="text-sm text-white">{modalInforme.correo}</div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Generador de mensaje IA — con contexto completo */}
            <GeneradorEmailIAConContexto empresa={modalInforme} />

            {/* Botones */}
            <div className="px-6 py-4 border-t border-zinc-800 flex gap-2 flex-wrap">
              {(modalInforme.website || modalInforme.analisis?.website)
                ? <a href={modalInforme.website || modalInforme.analisis?.website} target="_blank" rel="noreferrer"
                    className="flex-1 px-3 py-2 text-xs bg-teal-500/20 border border-teal-500/40 hover:bg-teal-500/30 rounded-xl text-teal-400 font-medium transition-all text-center">🌐 Sitio web</a>
                : <a href={`https://www.google.com/search?q=${encodeURIComponent(modalInforme.nombre)}+pagina+web`} target="_blank" rel="noreferrer"
                    className="flex-1 px-3 py-2 text-xs border border-zinc-700 hover:bg-zinc-800 rounded-xl text-zinc-500 hover:text-zinc-300 transition-all text-center">🌐 No registrado — buscar →</a>
              }
              <a href={`https://www.linkedin.com/sales/search/people?keywords=${encodeURIComponent(modalInforme.nombre)}`} target="_blank" rel="noreferrer"
                className="flex-1 px-3 py-2 text-xs border border-zinc-700 hover:bg-zinc-800 rounded-xl text-zinc-400 hover:text-white transition-all text-center">LinkedIn</a>
              <a href={`https://www.google.com/search?q=${encodeURIComponent(modalInforme.nombre)}+veritrade`} target="_blank" rel="noreferrer"
                className="flex-1 px-3 py-2 text-xs border border-zinc-700 hover:bg-zinc-800 rounded-xl text-zinc-400 hover:text-white transition-all text-center">Veritrade</a>
              <button onClick={()=>onAbrirIA(modalInforme.nombre)}
                className="flex-1 px-3 py-2 text-xs border border-zinc-700 hover:bg-zinc-800 rounded-xl text-zinc-400 hover:text-white transition-all">Re-analizar</button>
              <button onClick={()=>{setModal(modalInforme);setModalInforme(null);}}
                className="flex-1 px-3 py-2 text-xs bg-teal-500 hover:bg-orange-500 text-black font-bold rounded-xl transition-all">Editar</button>
            </div>
          </div>
        </div>
      )}

      {/* ── BARRA UNIFICADA CRM: analizando / completado / selección (sticky, no sube al top) ── */}
      {(lote || sel.size > 0) && (
        <div className="sticky bottom-4 z-30 w-full mt-4">
          <div className={`bg-zinc-900/95 border rounded-2xl shadow-2xl shadow-black/70 backdrop-blur overflow-hidden ${lote?.corriendo ? "border-teal-500/50" : lote ? "border-teal-500/30" : "border-teal-500/20"}`}>

            {/* Analizando */}
            {lote?.corriendo && (
              <div className="px-5 py-3">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <div className="w-2.5 h-2.5 rounded-full bg-teal-500 animate-pulse"/>
                    <span className="text-sm font-semibold text-white">Analizando {lote.actual}/{lote.total}</span>
                    <span className="text-green-400 text-xs">✅ {lote.completados}</span>
                    {lote.errores > 0 && <span className="text-red-400 text-xs">❌ {lote.errores}</span>}
                  </div>
                  <button onClick={()=>{ loteRef.current = false; }}
                    className="px-3 py-1 text-xs bg-red-500/20 border border-red-500/40 text-red-400 rounded-lg hover:bg-red-500/30 transition-all">⏹ Detener</button>
                </div>
                <div className="h-1.5 bg-zinc-800 rounded-full overflow-hidden">
                  <div className="h-full bg-teal-500 rounded-full transition-all duration-500" style={{width:`${(lote.actual/lote.total)*100}%`}}/>
                </div>
                {lote.nombreActual && <div className="text-xs text-gray-300 mt-1.5 truncate">⟳ {lote.nombreActual}</div>}
              </div>
            )}

            {/* Completado */}
            {lote && !lote.corriendo && (
              <div className="px-5 py-3">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-white">✅ Lote completado</span>
                    <span className="text-xs text-gray-300">{lote.completados} calificadas · ~${(lote.completados*0.02).toFixed(2)} USD</span>
                    {lote.errores > 0 && <span className="text-red-400 text-xs">❌ {lote.errores}</span>}
                  </div>
                  <div className="flex items-center gap-2">
                    <button onClick={()=>{setFiltroE("caliente");setLote(null);}} className="px-2 py-1 text-xs bg-orange-500/20 border border-orange-500/40 text-orange-400 rounded-lg">🔥</button>
                    <button onClick={()=>{setFiltroE("frio");setLote(null);}} className="px-2 py-1 text-xs bg-blue-500/20 border border-blue-500/40 text-blue-400 rounded-lg">🧊</button>
                    <button onClick={()=>{setFiltroE("descartado");setLote(null);}} className="px-2 py-1 text-xs bg-zinc-700 border border-zinc-600 text-zinc-400 rounded-lg">✖</button>
                    <button onClick={()=>setLote(null)} className="px-3 py-1 text-xs bg-zinc-800 text-zinc-400 rounded-lg hover:bg-zinc-700">Cerrar</button>
                  </div>
                </div>
                <div className="h-1.5 bg-zinc-800 rounded-full overflow-hidden mb-2">
                  <div className="h-full bg-teal-500 rounded-full" style={{width:"100%"}}/>
                </div>
                {lote.resultados?.length > 0 && (
                  <div className="space-y-1 max-h-36 overflow-y-auto border-t border-zinc-800 pt-2">
                    <div className="text-xs text-gray-300 uppercase tracking-wider mb-1">Toca el nombre para ver informe:</div>
                    {lote.resultados.map((r,i) => {
                      const cfg = ESTATUS_CFG[r.estatus] || ESTATUS_CFG.frio;
                      const emp = empresas.find(e => e.nombre === r.nombre);
                      return (
                        <div key={i} className="flex items-center gap-3 px-2 py-1.5 rounded-lg hover:bg-teal-50 transition-colors">
                          <button onClick={()=> emp?.score !== null && setModalInforme(emp)}
                            className={`text-xs font-medium flex-1 truncate text-left ${emp?.score !== null ? "text-teal-400 hover:text-teal-300 cursor-pointer" : "text-white cursor-default"}`}>
                            {r.nombre}{emp?.score !== null && <span className="text-zinc-600 ml-1">→ ver informe</span>}
                          </button>
                          <span className="text-xs shrink-0" style={{color:cfg.text}}>{cfg.emoji} {cfg.label}</span>
                          <span className="text-xs font-bold shrink-0" style={{color:r.score>=65?"#22c55e":r.score>=35?"#0891b2":"#ef4444"}}>{r.score}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Selección activa */}
            {sel.size > 0 && !lote && (
              <div className="px-5 py-3 flex items-center gap-3 flex-wrap">
                <span className="text-sm text-teal-300 font-medium">{sel.size} seleccionadas</span>
                <button onClick={analizarLote} className="text-sm font-bold text-teal-400 hover:text-teal-300 flex items-center gap-1.5 transition-colors">
                  🤖 Analizar con IA ({empresas.filter(e=>sel.has(e.id)&&e.score===null).length} sin score)
                </button>
                <button onClick={()=>eliminar(sel)} className="text-sm text-red-400 hover:text-red-300 transition-colors">Eliminar</button>
                <button onClick={()=>setSel(new Set())} className="text-sm text-gray-300 hover:text-zinc-400 ml-auto transition-colors">Cancelar</button>
              </div>
            )}

          </div>
        </div>
      )}
    </div>
  );
}
function IAView({ onGuardarEnCRM, defaultInput }) {
  const [input, setInput] = useState(defaultInput || "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [resultado, setResultado] = useState(null);
  const [historial, setHistorial] = useState([]);
  const [modalResultado, setModalResultado] = useState(null);
  const [modoIA, setModoIA] = useState("rapido");

  const analizar = async (modoParam, nombre) => {
    const modo = (typeof modoParam === "string" && (modoParam === "rapido" || modoParam === "completo")) ? modoParam : modoIA;
    const n = (typeof modoParam === "string" && modoParam !== "rapido" && modoParam !== "completo" ? modoParam : nombre || input).trim();
    if (!n) return;
    setInput(n);
    setModoIA(modo);
    setLoading(true); setError(""); setResultado(null);
    try {
      const data = modo === "rapido" ? await analizarEmpresaIARapido(n) : await analizarEmpresaIA(n);
      const r = {...data, empresa: n, ts: Date.now()};
      setResultado(r);
      setHistorial(p=>[r,...p.slice(0,19)]);
      apiFetch('/api/sesiones-analisis', { method: 'POST', body: {
        empresa_nombre: n, score: data.score, perfil_fx: data.perfil_fx,
        fx_nivel: data.fx_nivel, origen: 'crm', guardado_crm: false
      }}).catch(()=>{});
    } catch(e) {
      setError(e.message || "No se pudo analizar. Intenta de nuevo.");
    } finally { setLoading(false); }
  };

  // Auto-ejecutar análisis cuando se llega desde el CRM
  useEffect(() => {
    if (defaultInput && defaultInput.trim()) {
      setInput(defaultInput);
      analizar(defaultInput);
    }
  }, []);

  const guardarEnCRM = (r) => {
    onGuardarEnCRM({
      id: Date.now(), nombre: r.empresa, sector: r.sectores?.[0]||"Otro",
      estatus: r.estatus_sugerido||"frio", score: r.score, veritrade: false,
      notas: r.resumen, telefono:"", correo:"", contacto: r.cargo_objetivo||"",
      fecha: new Date().toISOString().split("T")[0], hora: "09:00",
      // Guardar análisis completo para verlo después
      analisis: {
        señales: r.señales,
        indicios_positivos: r.indicios_positivos,
        indicios_negativos: r.indicios_negativos,
        opener: r.opener,
        recomendacion: r.recomendacion,
        paises: r.paises,
        sectores: r.sectores,
        cargo_objetivo: r.cargo_objetivo,
        resumen: r.resumen,
        score: r.score,
        perfil_fx: r.perfil_fx,
        fx_nivel: r.fx_nivel,
        fx_probabilidad: r.fx_probabilidad,
        fx_justificacion: r.fx_justificacion,
        fx_volumen_estimado: r.fx_volumen_estimado,
      }
    });
    setModalResultado(null);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black text-gray-300">Calificador IA</h1>
        <p className="text-zinc-500 text-sm mt-1">La IA busca en internet y evalúa si la empresa opera en USD</p>
      </div>

      <div className="rounded-2xl border border-white/5 p-6" style={{background:"#1e2433"}}>
        <div className="flex gap-3">
          <input value={input} onChange={e=>setInput(e.target.value)} onKeyDown={e=>e.key==="Enter"&&analizar("rapido")}
            placeholder="NOMBRE DE EMPRESA SA DE CV..."
            disabled={loading}
            className="flex-1 border border-white/10 rounded-xl px-4 py-3 text-white text-sm placeholder-zinc-600 focus:outline-none focus:border-teal-500 disabled:opacity-50" style={{background:"#1e2433"}}/>
          <button onClick={()=>analizar("rapido")} disabled={loading||!input.trim()}
            className="px-4 py-3 bg-teal-500/20 hover:bg-teal-500/30 disabled:opacity-40 text-teal-300 font-bold text-sm rounded-xl transition-all whitespace-nowrap border border-teal-500/30">
            {loading&&modoIA==="rapido"?"Analizando...":"⚡ Rápido"}
          </button>
          <button onClick={()=>analizar("completo")} disabled={loading||!input.trim()}
            className="px-4 py-3 bg-purple-500/20 hover:bg-purple-500/30 disabled:opacity-40 text-purple-300 font-bold text-sm rounded-xl transition-all whitespace-nowrap border border-purple-500/30">
            {loading&&modoIA==="completo"?"Analizando...":"🔬 Completo"}
          </button>
        </div>
        <p className="text-xs text-gray-400 mt-2">💡 Usa la razón social oficial para mejores resultados</p>
      </div>

      {loading && (
        <div className="rounded-2xl border border-white/5 p-10 flex flex-col items-center gap-4" style={{background:"#1e2433"}}>
          <div className="relative w-14 h-14">
            <div className="absolute inset-0 rounded-full border-2 border-white/5"/>
            <div className="absolute inset-0 rounded-full border-2 border-t-teal-500 animate-spin"/>
            <div className="absolute inset-0 flex items-center justify-center text-xl">🔍</div>
          </div>
          <div className="text-center">
            <div className="text-white font-semibold">Investigando en internet...</div>
            <div className="text-zinc-600 text-sm mt-1">Buscando operaciones internacionales y señales USD</div>
          </div>
        </div>
      )}

      {error && <div className="bg-red-500/10 border border-red-500/30 rounded-2xl px-5 py-4 text-red-300 text-sm">⚠️ {error}</div>}

      {resultado && !loading && (() => {
        const l = SCORE_LEVEL(resultado.score);
        return (
          <div className="rounded-2xl border border-white/5 overflow-hidden" style={{background:"#1e2433",animation:"fadeUp 0.4s ease"}}>
            <div className="px-6 py-5 border-b border-zinc-800 flex items-center justify-between">
              <div>
                <div className="text-xs text-gray-300 uppercase tracking-widest mb-0.5">Resultado</div>
                <h3 className="text-white font-bold text-lg">{resultado.empresa}</h3>
                <div className="flex gap-2 mt-1.5">
                  {resultado.sectores?.map(s=><span key={s} className="px-2 py-0.5 text-xs border border-white/10 text-zinc-400 rounded-lg" style={{background:"#1e2433"}}>{s}</span>)}
                </div>
              </div>
              <div className="text-center">
                <div className="text-4xl font-black" style={{color:l.color}}>{resultado.score}</div>
                <div className="text-xs mt-0.5" style={{color:l.color}}>{l.emoji} {l.label}</div>
              </div>
            </div>
            <div className="px-6 py-4 border-b border-white/5">
              <p className="text-zinc-300 text-sm leading-relaxed">{resultado.resumen}</p>
            </div>
            <div className="px-6 py-4 flex items-center justify-between">
              <span className="font-bold text-sm" style={{color:l.color}}>{l.emoji} {resultado.recomendacion}</span>
              <div className="flex gap-2">
                <button onClick={()=>setModalResultado(resultado)} className="px-3 py-1.5 text-xs border border-zinc-700 rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800 transition-all">Ver detalle</button>
                <button onClick={()=>guardarEnCRM(resultado)} className="px-4 py-1.5 text-xs bg-teal-500 hover:bg-orange-500 text-black font-bold rounded-xl transition-all">+ Guardar en CRM</button>
              </div>
            </div>
          </div>
        );
      })()}

      {!loading && !resultado && !error && (
        <div className="border border-dashed border-zinc-800 rounded-2xl p-14 flex flex-col items-center gap-3 text-center">
          <div className="text-5xl">🤖</div>
          <div className="text-zinc-600 text-sm max-w-xs">Escribe el nombre de una empresa y presiona Enter para ver su análisis completo</div>
        </div>
      )}

      {historial.length > 0 && (
        <div className="rounded-2xl border border-white/5 overflow-hidden" style={{background:"#1e2433"}}>
          <div className="px-5 py-3 border-b border-zinc-800 flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">Historial de análisis</span>
            <button onClick={()=>setHistorial([])} className="text-xs text-gray-400 hover:text-gray-500">Limpiar</button>
          </div>
          <div className="divide-y divide-zinc-800/50">
            {historial.map((item,i)=>{
              const l = SCORE_LEVEL(item.score);
              return (
                <button key={i} onClick={()=>{ setResultado(item); setInput(item.empresa); }}
                  className="w-full flex items-center gap-4 px-5 py-3.5 hover:bg-zinc-800/40 transition-all text-left">
                  <div className="w-10 h-10 rounded-xl flex items-center justify-center font-black text-sm border shrink-0"
                    style={{borderColor:l.color+"50",color:l.color,background:l.color+"15"}}>{item.score}</div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm text-white font-medium truncate">{item.empresa}</div>
                    <div className="text-xs text-gray-300 truncate">{item.recomendacion}</div>
                  </div>
                  <span className="text-base">{l.emoji}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {modalResultado && (
        <ModalAnalisis empresa={modalResultado.empresa} resultado={modalResultado}
          onClose={()=>setModalResultado(null)} onGuardar={r=>{guardarEnCRM(r);}}/>
      )}

      <style>{`@keyframes fadeUp{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:translateY(0)}}`}</style>
    </div>
  );
}

// ─────────────────────────────────────────────
// MAIN APP
// ─────────────────────────────────────────────

// ─────────────────────────────────────────────
// VIEW: EXPLORADOR IMMEX (Módulo 4)
// ─────────────────────────────────────────────
function IMMEXView({ immexData, setImmexData, immexMeta, setImmexMeta, empresas, onGuardarEnCRM, onAbrirIA, sugerenciasHistorial, setSugerenciasHistorial }) {
  const [busq, setBusq] = useState("");
  const [filtroSector, setFiltroSector] = useState("todos");
  const [filtroEstado, setFiltroEstado] = useState("todos");
  const [cargandoSuger, setCargandoSuger] = useState(false);
  const [vistaHistorial, setVistaHistorial] = useState(null);
  const [modalEmpresa, setModalEmpresa] = useState(null);
  const [modalDuplicados, setModalDuplicados] = useState(false);
  const [selImmex, setSelImmex] = useState(new Set());
  const [loteImmex, setLoteImmex] = useState(null);
  const loteImmexRef = useRef(false);
  const fileRef = useRef();
  // Estado modal informe individual IMMEX (independiente del CRM)
  const [informeImmex, setInformeImmex] = useState(null); // { empresa, analisis }
  const [analizandoImmex, setAnalizandoImmex] = useState(null); // nombre cargando
  const [editImmex, setEditImmex] = useState(null); // edición notas locales

  // Sectores únicos del directorio cargado
  const sectoresUnicos = useMemo(() => {
    if (!immexData.length) return [];
    const s = [...new Set(immexData.map(e => e.sector).filter(Boolean))].sort();
    return s;
  }, [immexData]);

  const estadosUnicos = useMemo(() => {
    if (!immexData.length) return [];
    return [...new Set(immexData.map(e => e.estado).filter(Boolean))].sort();
  }, [immexData]);

  // Empresas CRM calientes para sugerencias
  const calientes = useMemo(() => empresas.filter(e => e.estatus === "caliente" && e.score >= 65), [empresas]);

  // Filtrar directorio IMMEX
  const filtradas = useMemo(() => {
    if (!immexData.length) return [];
    const q = busq.toLowerCase();
    return immexData.filter(e =>
      (!q || e.nombre?.toLowerCase().includes(q) || e.rfc?.toLowerCase().includes(q)) &&
      (filtroSector === "todos" || e.sector === filtroSector) &&
      (filtroEstado === "todos" || e.estado === filtroEstado)
    ).slice(0, 150); // máximo 150 para performance
  }, [immexData, busq, filtroSector, filtroEstado]);

  // Ya en CRM?
  const enCRM = useMemo(() => new Set(empresas.map(e => e.nombre?.toLowerCase().trim())), [empresas]);

  // Empresas IMMEX que ya están en CRM (para el modal de duplicados)
  const duplicados = useMemo(() => {
    if (!immexData.length) return [];
    return immexData.filter(im => enCRM.has(im.nombre?.toLowerCase().trim()));
  }, [immexData, enCRM]);

  // Análisis por lote desde IMMEX
  const analizarLoteImmex = async () => {
    const pendientes = [...selImmex]
      .map(nombre => filtradas.find(e => e.nombre === nombre))
      .filter(Boolean)
      .filter(e => !enCRM.has(e.nombre?.toLowerCase().trim()));
    if (!pendientes.length) { alert("Selecciona empresas que no estén ya en tu CRM"); return; }
    loteImmexRef.current = true;
    setLoteImmex({ total: pendientes.length, actual: 0, completados: 0, errores: 0, corriendo: true, nombreActual: "", resultados: [] });
    setSelImmex(new Set());

    for (let i = 0; i < pendientes.length; i++) {
      if (!loteImmexRef.current) break;
      const emp = pendientes[i];
      setLoteImmex(p => ({ ...p, actual: i + 1, nombreActual: emp.nombre }));
      let intentos = 0, exito = false;
      while (intentos < 2 && !exito) {
        try {
          if (intentos > 0) await new Promise(r => setTimeout(r, 6000));
          const data = await analizarEmpresaIA(emp.nombre);
          apiFetch('/api/sesiones-analisis', { method: 'POST', body: {
            empresa_nombre: emp.nombre, score: data.score, perfil_fx: data.perfil_fx,
            fx_nivel: data.fx_nivel, origen: 'immex', guardado_crm: true
          }}).catch(()=>{});
          // Guardar análisis en immexData para poder ver informe al tocar el nombre
          setImmexData(prev => prev.map(e => e.nombre === emp.nombre ? { ...e, _analisis: data } : e));
          // Guardar en CRM automáticamente
          onGuardarEnCRM({
            id: Date.now() + i,
            nombre: emp.nombre,
            sector: data.sectores?.[0] || emp.sector || "Manufactura General",
            estado: emp.estado || "",
            ciudad: emp.municipio || "",
            estatus: data.estatus_sugerido || "frio",
            score: data.score,
            veritrade: false,
            notas: data.resumen || "",
            telefono: emp.correo ? "" : "",
            correo: emp.correo || "",
            contacto: data.cargo_objetivo || "",
            fecha: new Date().toISOString().split("T")[0],
            hora: "09:00",
            website: data.website || null,
            analisis: {
              señales: data.señales, indicios_positivos: data.indicios_positivos,
              indicios_negativos: data.indicios_negativos, opener: data.opener,
              recomendacion: data.recomendacion, paises: data.paises,
              sectores: data.sectores, cargo_objetivo: data.cargo_objetivo,
              resumen: data.resumen, score: data.score, website: data.website || null,
              perfil_fx: data.perfil_fx, fx_nivel: data.fx_nivel,
              fx_probabilidad: data.fx_probabilidad, fx_justificacion: data.fx_justificacion,
              fx_volumen_estimado: data.fx_volumen_estimado,
            }
          });
          setLoteImmex(p => ({ ...p, completados: p.completados + 1,
            resultados: [...(p.resultados || []), { nombre: emp.nombre, estatus: data.estatus_sugerido || "frio", score: data.score }]
          }));
          exito = true;
        } catch {
          intentos++;
          if (intentos >= 2) setLoteImmex(p => ({ ...p, errores: p.errores + 1 }));
        }
      }
      if (i < pendientes.length - 1) {
        for (let t = 0; t < 25; t++) {
          if (!loteImmexRef.current) break;
          await new Promise(r => setTimeout(r, 200));
        }
      }
    }
    loteImmexRef.current = false;
    setLoteImmex(p => ({ ...p, corriendo: false }));
  };

  // Analizar empresa individual IMMEX — guarda análisis localmente, NO en CRM
  const analizarIndividualImmex = async (emp) => {
    if (emp._analisis) { setInformeImmex({ empresa: emp, analisis: emp._analisis }); return; }
    setAnalizandoImmex(emp.nombre);
    try {
      const data = await analizarEmpresaIA(emp.nombre);
      const empActualizada = { ...emp, _analisis: data };
      setImmexData(prev => prev.map(e => e.nombre === emp.nombre ? empActualizada : e));
      setInformeImmex({ empresa: empActualizada, analisis: data });
      apiFetch('/api/sesiones-analisis', { method: 'POST', body: {
        empresa_nombre: emp.nombre, score: data.score, perfil_fx: data.perfil_fx,
        fx_nivel: data.fx_nivel, origen: 'immex', guardado_crm: false
      }}).catch(()=>{});
    } catch (err) {
      alert("Error al analizar: " + err.message);
    } finally {
      setAnalizandoImmex(null);
    }
  };

  const analizarIndividualImmexRapido = async (emp) => {
    setAnalizandoImmex(emp.nombre + "_rapido");
    try {
      const data = await analizarEmpresaIARapido(emp.nombre);
      const empActualizada = { ...emp, _analisis: data };
      setImmexData(prev => prev.map(e => e.nombre === emp.nombre ? empActualizada : e));
      setInformeImmex({ empresa: empActualizada, analisis: data });
      apiFetch('/api/sesiones-analisis', { method: 'POST', body: {
        empresa_nombre: emp.nombre, score: data.score, perfil_fx: data.perfil_fx,
        fx_nivel: data.fx_nivel, origen: 'immex', guardado_crm: false
      }}).catch(()=>{});
    } catch (err) {
      alert("Error al analizar: " + err.message);
    } finally {
      setAnalizandoImmex(null);
    }
  };

  // Eliminar empresa del explorador (solo del listado IMMEX, no toca CRM)
  const eliminarDeImmex = (nombre) => {
    setImmexData(prev => prev.filter(e => e.nombre !== nombre));
    if (informeImmex?.empresa?.nombre === nombre) setInformeImmex(null);
  };

  // Guardar notas/edición locales en IMMEX sin afectar CRM
  const guardarEdicionImmex = (nombre, campos) => {
    setImmexData(prev => prev.map(e => e.nombre === nombre ? { ...e, ...campos } : e));
    setInformeImmex(prev => prev ? { ...prev, empresa: { ...prev.empresa, ...campos } } : prev);
    setEditImmex(null);
  };

  // Parsear CSV del directorio IMMEX
  const importarIMMEX = (e) => {
    const file = e.target.files[0]; if (!file) return;
    const r = new FileReader();
    r.onload = ev => {
      const text = ev.target.result;
      const lines = text.trim().split(/\r?\n/);
      const headers = lines[0].split(",").map(h => h.trim().replace(/^"|"$/g,"").toLowerCase());
      const datos = lines.slice(1).map((line, i) => {
        const cols = line.split(",");
        const obj = { id: i };
        headers.forEach((h, idx) => {
          const val = (cols[idx]||"").trim().replace(/^"|"$/g,"");
          if (h.includes("nombre") || h.includes("razon") || h.includes("empresa")) obj.nombre = val;
          else if (h.includes("rfc")) obj.rfc = val;
          else if (h.includes("sector") || h.includes("actividad") || h.includes("giro")) obj.sector = val;
          else if (h.includes("estado") || h.includes("entidad")) obj.estado = val;
          else if (h.includes("tipo") || h.includes("modalidad")) obj.tipo = val;
          else if (h.includes("municipio") || h.includes("ciudad")) obj.municipio = val;
        });
        return obj;
      }).filter(e => e.nombre && e.nombre.length > 2);
      setImmexData(datos);
      setImmexMeta({ archivo: file.name, fecha: new Date().toLocaleDateString("es-MX"), total: datos.length });
      e.target.value = "";
    };
    r.readAsText(file, "latin1");
  };

  // IA sugiere empresas similares a las calientes
  const generarSugerencias = async (esAdicional = false) => {
    if (!immexData.length) { alert("Primero importa el directorio IMMEX"); return; }
    if (!calientes.length) { alert("Necesitas al menos una empresa caliente en tu CRM"); return; }
    setCargandoSuger(true);
    try {
      // Para sugerencias adicionales, excluir las ya sugeridas en el historial activo
      const analisisActivo = vistaHistorial ? sugerenciasHistorial.find(h => h.id === vistaHistorial) : null;
      const yaVistos = esAdicional && analisisActivo
        ? analisisActivo.sugerencias.map(s => s.nombre.toLowerCase())
        : [];

      const nombresCalientes = calientes.slice(0, 5).map(e => e.nombre).join(", ");
      // Tomar muestra aleatoria del directorio para ampliar variedad
      const shuffled = [...immexData].sort(() => Math.random() - 0.5).slice(0, 400);
      const muestra = shuffled
        .filter(e => !yaVistos.includes(e.nombre?.toLowerCase()))
        .slice(0, 350)
        .map(e => `${e.nombre}|${e.sector || ""}|${e.estado || ""}`)
        .join("\n");

      const prompt = `Eres un experto en prospección B2B para servicios de cambio de divisas USD/MXN.

Mis mejores clientes actuales (calientes) son:
${nombresCalientes}

Del directorio IMMEX tengo estas empresas (nombre|sector|estado):
${muestra}

Identifica las 8 empresas del directorio IMMEX que más se parecen a mis clientes calientes en términos de sector, tamaño probable y necesidad de divisas.${esAdicional ? " Busca perfiles distintos a los ya sugeridos previamente." : ""}

Responde SOLO con JSON válido sin explicaciones:
{
  "sugerencias": [
    { "nombre": "...", "sector": "...", "estado": "...", "razon": "Por qué se parece a tus calientes en 1 frase corta" }
  ]
}`;

      const res = await fetch(`${BACKEND_URL}/api/analyze`, {
        method: "POST", headers: { "Content-Type": "application/json", ...(getToken() ? { "Authorization": `Bearer ${getToken()}` } : {}) },
        body: JSON.stringify({ model: "claude-haiku-4-5-20251001", max_tokens: 800, messages: [{ role: "user", content: prompt }] })
      });
      const data = await res.json();
      const allTxtImmex = (data.content||[]).filter(b=>b.type==="text").map(b=>b.text||"").join("\n");
      const textBlock = allTxtImmex ? { text: allTxtImmex } : null;
      if (textBlock) {
        const clean = textBlock.text.replace(/```json|```/g, "").trim();
        const match = clean.match(/\{[\s\S]*\}/);
        if (match) {
          const parsed = JSON.parse(match[0]);
          const nuevas = parsed.sugerencias || [];
          const fecha = new Date().toLocaleDateString("es-MX", { day: "2-digit", month: "short", year: "numeric" });
          const hora  = new Date().toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" });

          if (esAdicional && analisisActivo) {
            // Agregar al análisis activo
            setSugerenciasHistorial(prev => prev.map(h =>
              h.id === vistaHistorial
                ? { ...h, sugerencias: [...h.sugerencias, ...nuevas] }
                : h
            ));
          } else {
            // Crear nuevo análisis en el historial
            const nuevoId = Date.now();
            const nuevo = { id: nuevoId, fecha, hora, sugerencias: nuevas };
            setSugerenciasHistorial(prev => [nuevo, ...prev]);
            setVistaHistorial(nuevoId);
          }
        }
      }
    } catch (err) {
      alert("Error al generar sugerencias: " + err.message);
    }
    setCargandoSuger(false);
  };

  const eliminarAnalisis = (id) => {
    setSugerenciasHistorial(prev => prev.filter(h => h.id !== id));
    if (vistaHistorial === id) setVistaHistorial(sugerenciasHistorial.find(h => h.id !== id)?.id || null);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-black text-gray-300">Explorador IMMEX</h1>
          <p className="text-zinc-500 text-sm mt-1">Directorio oficial de empresas exportadoras/importadoras certificadas</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <a href="https://www.snice.gob.mx/cs/avi/snice/transparencia.programasfomento.html" target="_blank" rel="noreferrer"
            className="px-3 py-2 text-xs border border-zinc-700 hover:bg-zinc-800 text-zinc-400 hover:text-white rounded-xl transition-all">
            🌐 Descargar IMMEX
          </a>
          <button onClick={()=>fileRef.current?.click()}
            className="px-4 py-2 text-xs bg-teal-500 hover:bg-orange-500 text-black font-bold rounded-xl transition-all">
            ↑ Importar CSV
          </button>
          <input ref={fileRef} type="file" accept=".csv" className="hidden" onChange={importarIMMEX}/>
        </div>
      </div>

      {/* Banner recordatorio semana 2 */}
      {(() => { const d = new Date().getDate(); return d >= 8 && d <= 15; })() && (
        <div className="bg-blue-500/10 border border-blue-500/30 rounded-2xl p-4 flex items-center gap-3">
          <span className="text-2xl">📅</span>
          <div className="flex-1">
            <div className="text-blue-300 font-bold text-sm">Semana de actualización IMMEX</div>
            <div className="text-blue-400/70 text-xs mt-0.5">La SE actualiza el directorio esta semana. <a href="https://www.snice.gob.mx/cs/avi/snice/transparencia.programasfomento.html" target="_blank" rel="noreferrer" className="underline hover:text-blue-300">Descárgalo aquí</a> e impórtalo para mantener tu base al día.</div>
          </div>
          {immexMeta && <div className="text-xs text-gray-300 text-right">Actual:<br/>{immexMeta.fecha}</div>}
        </div>
      )}

      {/* Meta info del directorio */}
      {immexMeta ? (
        <div className="rounded-2xl border border-white/5 p-4 flex items-center gap-4 flex-wrap" style={{background:"#1e2433"}}>
          <div className="flex-1">
            <div className="text-xs text-gray-300">Directorio cargado</div>
            <div className="text-white font-bold text-sm">{immexMeta.archivo}</div>
          </div>
          <div className="text-center">
            <div className="text-2xl font-black text-teal-400">{immexData.length.toLocaleString()}</div>
            <div className="text-xs text-gray-300">empresas</div>
          </div>
          <div className="text-center">
            <div className="text-lg font-bold text-white">{immexMeta.fecha}</div>
            <div className="text-xs text-gray-300">importado</div>
          </div>
          <button className="text-center group" onClick={() => duplicados.length && setModalDuplicados(true)}>
            <div className={`text-lg font-bold ${duplicados.length ? "text-green-400 group-hover:text-green-300 underline decoration-dotted cursor-pointer" : "text-green-400"}`}>{duplicados.length}</div>
            <div className="text-xs text-gray-300">{duplicados.length ? "ya en CRM — ver ▾" : "ya en tu CRM"}</div>
          </button>
        </div>

      ) : (
        <div className="bg-zinc-900 border border-zinc-800 border-dashed rounded-2xl p-10 text-center">
          <div className="text-4xl mb-3">🏭</div>
          <div className="text-white font-bold mb-1">Sin directorio IMMEX cargado</div>
          <div className="text-zinc-500 text-sm mb-4">Descarga el CSV oficial de snice.gob.mx e impórtalo aquí</div>
          <div className="flex gap-2 justify-center">
            <a href="https://www.snice.gob.mx/cs/avi/snice/transparencia.programasfomento.html" target="_blank" rel="noreferrer"
              className="px-4 py-2 text-sm border border-zinc-700 hover:bg-zinc-800 text-zinc-400 rounded-xl">🌐 Ir a SNICE</a>
            <button onClick={()=>fileRef.current?.click()} className="px-4 py-2 text-sm bg-teal-500 hover:bg-orange-500 text-black font-bold rounded-xl">↑ Importar CSV</button>
          </div>
        </div>
      )}

      {/* Sugerencias IA — con historial por fecha */}
      {immexData.length > 0 && (
        <div className="rounded-2xl border border-white/5 overflow-hidden" style={{background:"#1e2433"}}>
          {/* Header */}
          <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between gap-3 flex-wrap">
            <div>
              <div className="text-white font-bold">🤖 Sugerencias IA</div>
              <div className="text-zinc-500 text-xs mt-0.5">Empresas IMMEX similares a tus {calientes.length} prospectos calientes · Se guardan por fecha</div>
            </div>
            <button onClick={() => generarSugerencias(false)} disabled={cargandoSuger}
              className="px-4 py-2 text-xs bg-teal-500 hover:bg-orange-500 disabled:opacity-50 text-black font-bold rounded-xl transition-all">
              {cargandoSuger ? "Analizando..." : "✨ Generar"}
            </button>
          </div>

          {/* Tabs de historial */}
          {sugerenciasHistorial.length > 0 && (
            <div className="flex gap-1 px-4 pt-3 pb-0 overflow-x-auto flex-wrap">
              {sugerenciasHistorial.map(h => (
                <div key={h.id} className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => setVistaHistorial(vistaHistorial === h.id ? null : h.id)}
                    className={`px-3 py-1.5 text-xs rounded-lg transition-all font-medium ${vistaHistorial === h.id ? "bg-teal-500/20 border border-teal-500/40 text-teal-400" : "border border-white/10 text-zinc-400 hover:text-white"}`}>
                    📅 {h.fecha} {h.hora} · {h.sugerencias.length} emp.
                  </button>
                  <button onClick={() => eliminarAnalisis(h.id)}
                    className="text-zinc-700 hover:text-red-400 transition-colors text-sm leading-none px-1">✕</button>
                </div>
              ))}
            </div>
          )}

          {/* Cuerpo — análisis activo */}
          {vistaHistorial && (() => {
            const activo = sugerenciasHistorial.find(h => h.id === vistaHistorial);
            if (!activo) return null;
            return (
              <div className="p-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 mb-3">
                  {activo.sugerencias.map((s, i) => {
                    const yaEnCRM = enCRM.has(s.nombre?.toLowerCase().trim());
                    return (
                      <div key={i} className="bg-zinc-800/60 border border-zinc-700/40 rounded-xl p-3 flex items-start gap-3">
                        <div className="w-7 h-7 rounded-lg bg-teal-500/20 flex items-center justify-center text-teal-400 font-bold text-xs flex-shrink-0">{i + 1}</div>
                        <div className="flex-1 min-w-0">
                          <div className="text-white text-sm font-medium truncate">{s.nombre}</div>
                          <div className="text-xs text-gray-300">{s.sector}{s.estado && ` · ${s.estado}`}</div>
                          <div className="text-xs text-teal-400/80 mt-1 italic">{s.razon}</div>
                        </div>
                        <div className="flex flex-col gap-1">
                          {yaEnCRM
                            ? <span className="text-xs text-green-400 font-medium whitespace-nowrap">✅ En CRM</span>
                            : <button onClick={() => { const emp = immexData.find(im=>im.nombre===s.nombre)||{nombre:s.nombre,sector:s.sector,estado:s.estado}; analizarIndividualImmex(emp); }} className="text-xs bg-zinc-700 hover:bg-zinc-600 text-white px-2 py-1 rounded-lg transition-all whitespace-nowrap">Analizar →</button>
                          }
                        </div>
                      </div>
                    );
                  })}
                </div>
                <button onClick={() => generarSugerencias(true)} disabled={cargandoSuger}
                  className="w-full py-2 text-xs border border-zinc-700 hover:bg-zinc-800 text-zinc-400 hover:text-white rounded-xl transition-all disabled:opacity-40">
                  {cargandoSuger ? "Buscando más..." : "➕ Generar sugerencias adicionales"}
                </button>
              </div>
            );
          })()}

          {/* Empty state */}
          {sugerenciasHistorial.length === 0 && (
            <div className="text-center text-zinc-600 text-sm py-8">
              {cargandoSuger ? "La IA está revisando tu directorio IMMEX..." : "Haz clic en Generar para que la IA identifique empresas similares a tus calientes"}
            </div>
          )}
          {sugerenciasHistorial.length > 0 && !vistaHistorial && (
            <div className="text-center text-zinc-700 text-xs py-5">Selecciona un análisis del historial para verlo</div>
          )}
        </div>
      )}

      {/* Explorador / buscador */}
      {immexData.length > 0 && (
        <div className="rounded-2xl border border-white/5 overflow-hidden" style={{background:"#1e2433"}}>
          <div className="p-4 border-b border-zinc-800 flex gap-2 flex-wrap items-center">
            <input value={busq} onChange={e=>setBusq(e.target.value)} placeholder="Buscar empresa o RFC..."
              className="flex-1 min-w-40 border border-white/10 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-teal-500" style={{background:"#1e2433"}}/>
            {sectoresUnicos.length > 0 && (
              <select value={filtroSector} onChange={e=>setFiltroSector(e.target.value)}
                className="border border-white/10 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-teal-500" style={{background:"#1e2433"}}>
                <option value="todos">Todos los sectores</option>
                {sectoresUnicos.map(s=><option key={s} value={s}>{s}</option>)}
              </select>
            )}
            {estadosUnicos.length > 0 && (
              <select value={filtroEstado} onChange={e=>setFiltroEstado(e.target.value)}
                className="border border-white/10 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-teal-500" style={{background:"#1e2433"}}>
                <option value="todos">Todos los estados</option>
                {estadosUnicos.map(s=><option key={s} value={s}>{s}</option>)}
              </select>
            )}
            <span className="text-xs text-gray-300 self-center">{filtradas.length} resultados</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-800 text-xs text-gray-300 uppercase tracking-wider">
                  <th className="px-4 py-3 text-left w-8">
                    <input type="checkbox" className="accent-teal-500"
                      checked={selImmex.size === filtradas.filter(e=>!enCRM.has(e.nombre?.toLowerCase().trim())).length && filtradas.filter(e=>!enCRM.has(e.nombre?.toLowerCase().trim())).length > 0}
                      onChange={() => {
                        const noEnCRM = filtradas.filter(e=>!enCRM.has(e.nombre?.toLowerCase().trim())).map(e=>e.nombre);
                        setSelImmex(selImmex.size === noEnCRM.length ? new Set() : new Set(noEnCRM));
                      }}/>
                  </th>
                  <th className="px-4 py-3 text-left">Empresa</th>
                  <th className="px-4 py-3 text-left hidden md:table-cell">RFC</th>
                  <th className="px-4 py-3 text-left hidden lg:table-cell">Sector</th>
                  <th className="px-4 py-3 text-left hidden lg:table-cell">Estado</th>
                  <th className="px-4 py-3 text-left">CRM</th>
                  <th className="px-4 py-3 text-right">Acción</th>
                </tr>
              </thead>
              <tbody>
                {filtradas.map((e,i) => {
                  const yaEnCRM = enCRM.has(e.nombre?.toLowerCase().trim());
                  const seleccionada = selImmex.has(e.nombre);
                  return (
                    <tr key={i} className={`border-b border-zinc-800/50 hover:bg-zinc-800/20 transition-colors group ${seleccionada?"bg-teal-500/5":""}`}>
                      <td className="px-4 py-3">
                        {!yaEnCRM && (
                          <input type="checkbox" className="accent-teal-500" checked={seleccionada}
                            onChange={() => {
                              const n = new Set(selImmex);
                              n.has(e.nombre) ? n.delete(e.nombre) : n.add(e.nombre);
                              setSelImmex(n);
                            }}/>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className={`font-medium text-sm ${e._analisis?"text-[#0891b2]":"text-white"}`}>{e.nombre}</div>
                        {e.tipo && <div className="text-xs text-gray-300">{e.tipo}</div>}
                      </td>
                      <td className="px-4 py-3 hidden md:table-cell text-zinc-500 text-xs font-mono">{e.rfc||"—"}</td>
                      <td className="px-4 py-3 hidden lg:table-cell text-zinc-500 text-xs">{e.sector||"—"}</td>
                      <td className="px-4 py-3 hidden lg:table-cell text-zinc-500 text-xs">{e.estado||"—"}</td>
                      <td className="px-4 py-3">
                        {yaEnCRM
                          ? <span className="text-xs text-green-400 font-medium">✅ En CRM</span>
                          : <span className="text-xs text-gray-400">—</span>}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-3">
                          {analizandoImmex === e.nombre || analizandoImmex === e.nombre + "_rapido"
                            ? <span className="text-xs text-teal-400 animate-pulse">
                                {analizandoImmex === e.nombre + "_rapido" ? "⚡ Analizando..." : "🔬 Analizando..."}
                              </span>
                            : e._analisis
                              ? <div className="flex items-center gap-2">
                                  {e._analisis.modo === "rapido" && (
                                    <span className="text-xs px-1.5 py-0.5 rounded" style={{background:"rgba(34,211,238,0.15)",color:"#F59E0B"}}>⚡ Rápido</span>
                                  )}
                                  <button onClick={()=>setInformeImmex({empresa:e, analisis:e._analisis})} className="text-xs text-teal-400 hover:text-teal-300 font-medium transition-colors">Ver →</button>
                                  <button onClick={()=>analizarIndividualImmex({...e,_analisis:null})} title="Análisis completo" className="text-xs text-gray-300 hover:text-purple-400 transition-colors">🔬</button>
                                </div>
                              : <div className="flex items-center gap-2">
                                  <button onClick={()=>analizarIndividualImmexRapido(e)}
                                    className="text-xs font-medium px-2 py-0.5 rounded transition-all"
                                    style={{background:"rgba(34,211,238,0.12)",color:"#F59E0B",border:"1px solid rgba(34,211,238,0.25)"}}>
                                    ⚡ Rápido
                                  </button>
                                  <button onClick={()=>analizarIndividualImmex(e)}
                                    className="text-xs font-medium px-2 py-0.5 rounded transition-all"
                                    style={{background:"rgba(167,139,250,0.12)",color:"#A78BFA",border:"1px solid rgba(167,139,250,0.25)"}}>
                                    🔬 Completo
                                  </button>
                                </div>
                          }
                          <button onClick={()=>eliminarDeImmex(e.nombre)}
                            className="text-zinc-700 hover:text-red-400 transition-colors opacity-0 group-hover:opacity-100 text-xs">✕</button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {filtradas.length === 150 && (
            <div className="px-4 py-3 border-t border-zinc-800 text-xs text-gray-300 text-center">
              Mostrando primeros 150 resultados — refina tu búsqueda para ver más
            </div>
          )}
        </div>
      )}

      {/* ── MODAL INFORME IA IMMEX (local, independiente del CRM) ── */}
      {informeImmex && (() => {
        const { empresa, analisis: r } = informeImmex;
        const l = SCORE_LEVEL(r.score ?? 0);
        const circ = 2*Math.PI*48;
        const dash = ((Math.min(100, r.score??0))/100)*circ;
        const yaEnCRM = enCRM.has(empresa.nombre?.toLowerCase().trim());
        return (
          <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={()=>setInformeImmex(null)}>
            <div className="bg-zinc-900 border border-zinc-700 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-2xl" onClick={e=>e.stopPropagation()}>
              {/* Header */}
              <div className="px-6 py-4 border-b border-zinc-800 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 mb-0.5">
                    <div className="text-xs text-teal-500/70 uppercase tracking-widest">Análisis IA · Explorador IMMEX</div>
                    {r.modo === "rapido"
                      ? <span className="text-xs font-medium px-2 py-0.5 rounded-md" style={{background:"rgba(34,211,238,0.15)",color:"#F59E0B",border:"1px solid rgba(34,211,238,0.3)"}}>⚡ Modo rápido · ~$0.03</span>
                      : <span className="text-xs font-medium px-2 py-0.5 rounded-md" style={{background:"rgba(167,139,250,0.12)",color:"#A78BFA",border:"1px solid rgba(167,139,250,0.25)"}}>🔬 Análisis completo · ~$0.10</span>
                    }
                  </div>
                  <h2 className="text-white font-bold text-lg leading-tight truncate">{empresa.nombre}</h2>
                  <div className="text-xs text-gray-300 mt-0.5">{empresa.sector} · {empresa.estado}</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {!yaEnCRM
                    ? <button onClick={()=>{ onGuardarEnCRM({ id:Date.now(), nombre:empresa.nombre, sector:r.sectores?.[0]||empresa.sector||"Otro", estado:empresa.estado||"", ciudad:empresa.municipio||"", estatus:r.estatus_sugerido||"frio", score:r.score, veritrade:false, notas:r.resumen||"", correo:empresa.correo||"", contacto:r.cargo_objetivo||"", fecha:new Date().toISOString().split("T")[0], hora:"09:00", website:r.website||null, analisis:r }); alert("✅ Guardado en CRM"); }}
                        className="px-3 py-1.5 text-xs bg-teal-500 hover:bg-orange-500 text-black font-bold rounded-xl">+ Guardar en CRM</button>
                    : <span className="text-xs text-green-400 border border-green-500/30 px-3 py-1.5 rounded-xl">✅ En CRM</span>
                  }
                  {r.modo === "rapido" && (
                    <button onClick={()=>{ setInformeImmex(null); analizarIndividualImmex({...empresa, _analisis:null}); }}
                      className="px-3 py-1.5 text-xs font-medium rounded-xl transition-all"
                      style={{background:"rgba(167,139,250,0.12)",color:"#A78BFA",border:"1px solid rgba(167,139,250,0.25)"}}>
                      🔬 Análisis completo
                    </button>
                  )}
                  <button onClick={()=>setInformeImmex(null)} className="text-zinc-500 hover:text-white text-2xl leading-none">×</button>
                </div>
              </div>
              <div className="overflow-y-auto flex-1">
                {/* Score + resumen */}
                <div className="px-6 py-5 border-b border-zinc-800 flex items-center gap-6">
                  <div className="relative shrink-0">
                    <svg width="112" height="112" viewBox="0 0 112 112">
                      <circle cx="56" cy="56" r="48" fill="none" stroke="#27272a" strokeWidth="8"/>
                      <circle cx="56" cy="56" r="48" fill="none" stroke={l.color} strokeWidth="8"
                        strokeDasharray={`${dash} ${circ-dash}`} strokeLinecap="round" transform="rotate(-90 56 56)"
                        style={{transition:"stroke-dasharray 1s ease"}}/>
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center">
                      <span className="text-2xl font-black text-gray-300">{r.score}</span>
                      <span className="text-xs text-gray-300">score</span>
                    </div>
                  </div>
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-2 flex-wrap">
                      <span className="text-lg">{l.emoji}</span>
                      <span className="font-bold text-sm" style={{color:l.color}}>{l.label} potencial</span>
                      {r.website
                        ? <a href={r.website} target="_blank" rel="noreferrer" className="px-2 py-0.5 text-xs bg-teal-500/20 border border-teal-500/40 text-teal-400 rounded-lg hover:bg-teal-500/30">🌐 Sitio web</a>
                        : <a href={`https://www.google.com/search?q=${encodeURIComponent(empresa.nombre)}+pagina+web`} target="_blank" rel="noreferrer" className="px-2 py-0.5 text-xs border border-zinc-700 text-zinc-500 hover:text-zinc-300 rounded-lg">🌐 Buscar web →</a>
                      }
                    </div>
                    <p className="text-zinc-400 text-sm leading-relaxed">{r.resumen}</p>
                  </div>
                </div>
                {/* Señales */}
                <div className="px-6 py-4 border-b border-zinc-800 grid grid-cols-2 gap-3">
                  {[["Operaciones internacionales",r.señales?.operaciones_internacionales??0,35],
                    ["Volumen estimado",r.señales?.volumen_estimado??0,25],
                    ["Sector favorable",r.señales?.sector_favorable??0,20],
                    ["Tamaño empresa",r.señales?.tamaño_empresa??0,20]].map(([lbl,val,mx])=>(
                    <div key={lbl}>
                      <div className="flex justify-between text-xs mb-1"><span className="text-gray-500">{lbl}</span><span className="text-gray-600">{val}/{mx}</span></div>
                      <div className="h-1.5 bg-zinc-800 rounded-full overflow-hidden">
                        <div className="h-full bg-teal-500 rounded-full" style={{width:`${(val/mx)*100}%`,transition:"width 0.8s ease"}}/>
                      </div>
                    </div>
                  ))}
                </div>
                {/* Perfil FX IMMEX */}
                {(r.perfil_fx || r.fx_nivel) && (() => {
                  const perfilCfg = {
                    inbound:  { label:"FX Inbound",  desc:"Recibe ingresos en divisas",    color:"#1D9E75", bg:"rgba(29,158,117,0.12)", border:"rgba(29,158,117,0.3)",  emoji:"📥" },
                    outbound: { label:"FX Outbound", desc:"Realiza pagos en divisas",       color:"#378ADD", bg:"rgba(55,138,221,0.12)",  border:"rgba(55,138,221,0.3)",  emoji:"📤" },
                    mixto:    { label:"FX Mixto",    desc:"Ingresos y pagos en divisas",    color:"#7F77DD", bg:"rgba(127,119,221,0.12)", border:"rgba(127,119,221,0.3)", emoji:"🔄" },
                  };
                  const nivelCfg = { alto:{color:"#22c55e",label:"Alto"}, medio:{color:"#0891b2",label:"Medio"}, bajo:{color:"#ef4444",label:"Bajo"} };
                  const pc = perfilCfg[r.perfil_fx] || perfilCfg.outbound;
                  const nc = nivelCfg[r.fx_nivel] || nivelCfg.bajo;
                  const prob = r.fx_probabilidad ?? 0;
                  return (
                    <div className="px-6 py-4 border-b border-white/5">
                      <div className="text-xs text-gray-300 uppercase tracking-wider mb-3">🌍 Perfil FX</div>
                      <div className="bg-zinc-800/40 rounded-xl p-4 space-y-3">
                        <div className="flex items-center gap-3 flex-wrap">
                          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold"
                            style={{background:pc.bg, borderColor:pc.border, color:pc.color}}>
                            {pc.emoji} {pc.label}
                          </span>
                          <span className="text-xs text-gray-300">{pc.desc}</span>
                          <span className="ml-auto inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-bold"
                            style={{background:nc.color+"18", color:nc.color}}>
                            Volumen {nc.label}
                          </span>
                        </div>
                        {r.fx_volumen_estimado && (
                          <div className="flex items-center gap-2">
                            <span className="text-xs text-gray-300">Volumen estimado:</span>
                            <span className="text-xs text-white font-semibold">{r.fx_volumen_estimado}</span>
                          </div>
                        )}
                        <div>
                          <div className="flex justify-between text-xs mb-1">
                            <span className="text-gray-500">Probabilidad de operar con divisas</span>
                            <span className="font-bold" style={{color:prob>=65?"#22c55e":prob>=35?"#0891b2":"#ef4444"}}>{prob}%</span>
                          </div>
                          <div className="h-1.5 bg-zinc-700 rounded-full overflow-hidden">
                            <div className="h-full rounded-full" style={{width:`${prob}%`, background:prob>=65?"#22c55e":prob>=35?"#0891b2":"#ef4444", transition:"width 0.8s ease"}}/>
                          </div>
                        </div>
                        {r.fx_justificacion && (
                          <p className="text-xs text-zinc-400 leading-relaxed italic">"{r.fx_justificacion}"</p>
                        )}
                        {r.perfil_fx && (() => {
                          const insightCfg = {
                            inbound:  { bg:"rgba(29,158,117,0.08)", border:"rgba(29,158,117,0.25)", color:"#1D9E75", text:"Oportunidad: conversión de divisas a MXN, optimización de tipo de cambio y estrategias de cobertura para ingresos en USD." },
                            outbound: { bg:"rgba(55,138,221,0.08)", border:"rgba(55,138,221,0.25)", color:"#378ADD", text:"Oportunidad: compra de divisas para pagos internacionales, cobertura de tipo de cambio y optimización de costos de importación." },
                            mixto:    { bg:"rgba(127,119,221,0.08)", border:"rgba(127,119,221,0.25)", color:"#7F77DD", text:"Oportunidad doble: gestión de exposición cambiaria bilateral, cobertura de pagos e ingresos en divisas simultáneamente." },
                          };
                          const ic = insightCfg[r.perfil_fx];
                          if (!ic) return null;
                          return (
                            <div className="rounded-lg border px-3 py-2.5" style={{background:ic.bg, borderColor:ic.border}}>
                              <span className="text-xs font-semibold" style={{color:ic.color}}>💡 Insight comercial: </span>
                              <span className="text-xs" style={{color:ic.color}}>{ic.text}</span>
                            </div>
                          );
                        })()}
                      </div>
                    </div>
                  );
                })()}
                {/* Indicios */}
                <div className="px-6 py-4 border-b border-zinc-800 grid sm:grid-cols-2 gap-4">
                  <div>
                    <div className="text-xs text-gray-300 uppercase tracking-wider mb-2">✅ Positivos</div>
                    <div className="flex flex-wrap gap-1.5">
                      {r.indicios_positivos?.map((t,i)=>(
                        <span key={i} className="px-2 py-1 rounded-lg text-xs border" style={{background:"rgba(34,197,94,0.1)",borderColor:"rgba(34,197,94,0.3)",color:"#4ade80"}}>{t}</span>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-gray-300 uppercase tracking-wider mb-2">⚠️ Negativos</div>
                    <div className="flex flex-wrap gap-1.5">
                      {r.indicios_negativos?.map((t,i)=>(
                        <span key={i} className="px-2 py-1 rounded-lg text-xs border" style={{background:"rgba(239,68,68,0.1)",borderColor:"rgba(239,68,68,0.3)",color:"#f87171"}}>{t}</span>
                      ))}
                    </div>
                  </div>
                </div>
                {/* Estrategia */}
                <div className="px-6 py-4 border-b border-white/5">
                  <div className="text-xs text-gray-300 uppercase tracking-wider mb-3">🎯 Estrategia de contacto</div>
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div className="bg-zinc-800 rounded-xl px-4 py-3">
                      <div className="text-xs text-gray-300 mb-1">Cargo objetivo</div>
                      <div className="text-white font-semibold text-sm">{r.cargo_objetivo||"Director de Finanzas"}</div>
                    </div>
                    <div className="bg-zinc-800 rounded-xl px-4 py-3">
                      <div className="text-xs text-gray-300 mb-1">Apertura sugerida</div>
                      <div className="text-zinc-300 text-sm italic">"{r.opener}"</div>
                    </div>
                  </div>
                </div>
                {/* Notas locales editables */}
                <div className="px-6 py-4 border-b border-white/5">
                  <div className="flex items-center justify-between mb-2">
                    <div className="text-xs text-gray-300 uppercase tracking-wider">📝 Notas internas (solo IMMEX)</div>
                    {editImmex?.nombre !== empresa.nombre && (
                      <button onClick={()=>setEditImmex({nombre:empresa.nombre, notas:empresa._notasImmex||""})}
                        className="text-xs text-gray-300 hover:text-teal-400 transition-colors">✎ Editar</button>
                    )}
                  </div>
                  {editImmex?.nombre === empresa.nombre
                    ? <div className="space-y-2">
                        <textarea value={editImmex.notas} onChange={e=>setEditImmex(p=>({...p,notas:e.target.value}))}
                          placeholder="Agrega notas sobre esta empresa..." rows={3}
                          className="w-full border border-white/10 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-teal-500 resize-none" style={{background:"#1e2433"}}/>
                        <div className="flex gap-2 justify-end">
                          <button onClick={()=>setEditImmex(null)} className="px-3 py-1.5 text-xs text-zinc-400 hover:text-white">Cancelar</button>
                          <button onClick={()=>guardarEdicionImmex(empresa.nombre,{_notasImmex:editImmex.notas})}
                            className="px-4 py-1.5 text-xs bg-zinc-700 hover:bg-zinc-600 text-white rounded-xl">Guardar notas</button>
                        </div>
                      </div>
                    : <div className="text-sm text-gray-300 italic">{empresa._notasImmex||"Sin notas. Haz clic en Editar para agregar."}</div>
                  }
                </div>
                {/* Footer */}
                <div className="px-6 py-4 flex items-center justify-between flex-wrap gap-2">
                  <div className="flex gap-2 flex-wrap">
                    {(empresa._analisis?.website || empresa.website)
                      ? <a href={empresa._analisis?.website || empresa.website} target="_blank" rel="noreferrer"
                          className="px-3 py-1.5 text-xs bg-teal-500/20 border border-teal-500/40 text-teal-400 hover:bg-teal-500/30 rounded-xl transition-all">🌐 Sitio web</a>
                      : <a href={`https://www.google.com/search?q=${encodeURIComponent(empresa.nombre)}+pagina+web`} target="_blank" rel="noreferrer"
                          className="px-3 py-1.5 text-xs border border-zinc-700 rounded-xl text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800 transition-all">🌐 No registrado — buscar →</a>
                    }
                    <a href={`https://www.linkedin.com/sales/search/people?keywords=${encodeURIComponent(empresa.nombre)}`} target="_blank" rel="noreferrer"
                      className="px-3 py-1.5 text-xs border border-zinc-700 rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800 transition-all">LinkedIn</a>
                    <a href={`https://www.google.com/search?q=${encodeURIComponent(empresa.nombre)}+veritrade`} target="_blank" rel="noreferrer"
                      className="px-3 py-1.5 text-xs border border-zinc-700 rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800 transition-all">Veritrade</a>
                    <button onClick={()=>analizarIndividualImmex({...empresa,_analisis:null})}
                      className="px-3 py-1.5 text-xs border border-zinc-700 rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800 transition-all">🔄 Re-analizar</button>
                  </div>
                  <button onClick={()=>{ if(confirm(`¿Eliminar "${empresa.nombre}" del explorador IMMEX?`)) eliminarDeImmex(empresa.nombre); }}
                    className="px-3 py-1.5 text-xs border border-red-500/30 text-red-400 hover:bg-red-500/10 rounded-xl transition-all">
                    🗑 Eliminar de IMMEX
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── MODAL DUPLICADOS ── */}
      {modalDuplicados && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={()=>setModalDuplicados(false)}>
          <div className="bg-zinc-900 border border-zinc-700 rounded-2xl w-full max-w-xl max-h-[80vh] flex flex-col" onClick={e=>e.stopPropagation()}>
            <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between">
              <div>
                <div className="text-white font-bold">✅ Empresas IMMEX en tu CRM</div>
                <div className="text-zinc-500 text-xs mt-0.5">{duplicados.length} empresas del directorio ya están registradas</div>
              </div>
              <button onClick={()=>setModalDuplicados(false)} className="text-zinc-500 hover:text-white text-xl">×</button>
            </div>
            <div className="overflow-y-auto flex-1 divide-y divide-zinc-800">
              {duplicados.map((d,i) => {
                const enCRMCompleta = empresas.find(e => e.nombre?.toLowerCase().trim() === d.nombre?.toLowerCase().trim());
                return (
                  <div key={i} className="px-5 py-3 flex items-center gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="text-white text-sm font-medium truncate">{d.nombre}</div>
                      <div className="text-xs text-gray-300">{d.sector} · {d.estado}</div>
                    </div>
                    {enCRMCompleta && (
                      <div className="flex items-center gap-2 shrink-0">
                        {enCRMCompleta.score !== null && (
                          <span className="text-xs font-bold px-2 py-0.5 rounded-md border"
                            style={{color: enCRMCompleta.score>=65?"#22c55e":enCRMCompleta.score>=35?"#0891b2":"#ef4444",
                                    background: (enCRMCompleta.score>=65?"#22c55e":enCRMCompleta.score>=35?"#0891b2":"#ef4444")+"18",
                                    borderColor: (enCRMCompleta.score>=65?"#22c55e":enCRMCompleta.score>=35?"#0891b2":"#ef4444")+"40"}}>
                            {enCRMCompleta.score}
                          </span>
                        )}
                        <span className="text-xs px-2 py-0.5 rounded-md border"
                          style={{color: ESTATUS_CFG[enCRMCompleta.estatus]?.text, background: ESTATUS_CFG[enCRMCompleta.estatus]?.bg, borderColor: ESTATUS_CFG[enCRMCompleta.estatus]?.border}}>
                          {ESTATUS_CFG[enCRMCompleta.estatus]?.emoji} {ESTATUS_CFG[enCRMCompleta.estatus]?.label}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ── BARRA FLOTANTE LOTE IMMEX ── */}
      {(loteImmex || selImmex.size > 0) && (
        <div className="sticky bottom-4 z-30 w-full mt-4">
          <div className={`bg-zinc-900/95 border rounded-2xl shadow-2xl shadow-black/70 backdrop-blur overflow-hidden ${loteImmex?.corriendo ? "border-teal-500/50" : loteImmex ? "border-teal-500/30" : "border-teal-500/20"}`}>

            {/* Analizando */}
            {loteImmex?.corriendo && (
              <div className="px-5 py-3">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <div className="w-2.5 h-2.5 rounded-full bg-teal-500 animate-pulse"/>
                    <span className="text-sm font-semibold text-white">Analizando IMMEX {loteImmex.actual}/{loteImmex.total}</span>
                    <span className="text-green-400 text-xs">✅ {loteImmex.completados}</span>
                    {loteImmex.errores > 0 && <span className="text-red-400 text-xs">❌ {loteImmex.errores}</span>}
                  </div>
                  <button onClick={() => { loteImmexRef.current = false; }}
                    className="px-3 py-1 text-xs bg-red-500/20 border border-red-500/40 text-red-400 rounded-lg hover:bg-red-500/30 transition-all">⏹ Detener</button>
                </div>
                <div className="h-1.5 bg-zinc-800 rounded-full overflow-hidden">
                  <div className="h-full bg-teal-500 rounded-full transition-all duration-500" style={{width:`${(loteImmex.actual/loteImmex.total)*100}%`}}/>
                </div>
                {loteImmex.nombreActual && <div className="text-xs text-gray-300 mt-1.5 truncate">⟳ {loteImmex.nombreActual}</div>}
              </div>
            )}

            {/* Completado */}
            {loteImmex && !loteImmex.corriendo && (
              <div className="px-5 py-3">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-white">✅ Lote IMMEX completado</span>
                    <span className="text-xs text-gray-300">{loteImmex.completados} agregadas al CRM</span>
                    {loteImmex.errores > 0 && <span className="text-red-400 text-xs">❌ {loteImmex.errores}</span>}
                  </div>
                  <button onClick={()=>setLoteImmex(null)} className="px-3 py-1 text-xs bg-zinc-800 text-zinc-400 rounded-lg hover:bg-zinc-700">Cerrar</button>
                </div>
                {loteImmex.resultados?.length > 0 && (
                  <div className="space-y-1 max-h-40 overflow-y-auto border-t border-zinc-800 pt-2 mt-1">
                    <div className="text-xs text-gray-300 uppercase tracking-wider mb-1">Empresas analizadas — toca el nombre para ver informe:</div>
                    {loteImmex.resultados.map((r,i) => {
                      const cfg = ESTATUS_CFG[r.estatus] || ESTATUS_CFG.frio;
                      const empCompleta = immexData.find(e => e.nombre === r.nombre);
                      return (
                        <div key={i} className="flex items-center gap-3 px-2 py-1.5 rounded-lg hover:bg-teal-50 transition-colors">
                          <button
                            onClick={() => empCompleta?._analisis && setInformeImmex({empresa: empCompleta, analisis: empCompleta._analisis})}
                            className={`text-xs font-medium flex-1 truncate text-left ${empCompleta?._analisis ? "text-teal-400 hover:text-teal-300 cursor-pointer" : "text-white cursor-default"}`}>
                            {r.nombre}
                            {empCompleta?._analisis && <span className="text-zinc-600 ml-1">→ ver informe</span>}
                          </button>
                          <span className="text-xs shrink-0" style={{color:cfg.text}}>{cfg.emoji} {cfg.label}</span>
                          <span className="text-xs font-bold shrink-0" style={{color: r.score>=65?"#22c55e":r.score>=35?"#0891b2":"#ef4444"}}>{r.score}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Selección activa */}
            {selImmex.size > 0 && !loteImmex && (
              <div className="px-5 py-3 flex items-center gap-3">
                <span className="text-sm text-teal-300 font-medium">{selImmex.size} seleccionadas</span>
                <button onClick={analizarLoteImmex}
                  className="text-sm font-bold text-teal-400 hover:text-teal-300 flex items-center gap-1.5 transition-colors">
                  🤖 Analizar con IA → guardar en CRM
                </button>
                <button onClick={()=>setSelImmex(new Set())} className="text-sm text-gray-300 hover:text-zinc-400 ml-auto">Cancelar</button>
              </div>
            )}

          </div>
        </div>
      )}

      {/* Sesión de análisis */}
      <SesionAnalisis />
    </div>
  );
}

const NAV = [
  { id: "dashboard",  label: "Dashboard",       icon: "📊" },
  { id: "crm",        label: "CRM",             icon: "📋" },
  { id: "pipeline",   label: "Pipeline",        icon: "🗂️" },
  { id: "calendario", label: "Calendario",      icon: "📅" },
  { id: "ia",         label: "Calificador IA",  icon: "🤖" },
  { id: "reporte",    label: "Reporte",         icon: "📄" },
  { id: "immex",      label: "Explorador IMMEX", icon: "🏭" },
];


// ─────────────────────────────────────────────
// MODAL EVENTO CALENDARIO — editar/completar/eliminar
// ─────────────────────────────────────────────
function ModalEventoEditable({ evento, onClose, onUpdate, onDelete }) {
  const [editando, setEditando] = useState(false);
  const [nota, setNota] = useState(evento.nota || "");
  const [guardando, setGuardando] = useState(false);

  // Fecha y hora editables — usar hora local (no ISO/UTC) para evitar desfase UTC-6
  const fechaOrig = evento.fecha_programada ? new Date(evento.fecha_programada) : new Date();
  const toInputDate = (d) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
  const toInputTime = (d) => `${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}`;
  const [fecha, setFecha] = useState(toInputDate(fechaOrig));
  const [hora, setHora] = useState(toInputTime(fechaOrig));

  const guardar = async () => {
    setGuardando(true);
    try {
      const [y,m,d] = fecha.split("-").map(Number);
      const [hh,mm] = hora.split(":").map(Number);
      const fechaProg = new Date(y, m-1, d, hh, mm, 0).toISOString();
      await apiFetch(`/api/interacciones/${evento.id}`, {
        method: "PUT",
        body: { nota: nota.trim(), fecha_programada: fechaProg }
      });
      onUpdate({ ...evento, nota: nota.trim(), fecha_programada: fechaProg });
    } catch(e) { console.warn(e); }
    setGuardando(false);
  };

  const toggleCompletado = async () => {
    const nuevo = !evento.completado;
    try {
      await apiFetch(`/api/interacciones/${evento.id}`, { method: "PUT", body: { completado: nuevo } });
      onUpdate({ ...evento, completado: nuevo });
    } catch(e) { console.warn(e); }
  };

  const eliminar = async () => {
    if (!confirm("¿Eliminar este recordatorio?")) return;
    try {
      await apiFetch(`/api/interacciones/${evento.id}`, { method: "DELETE" });
      onDelete(evento.id);
    } catch(e) { console.warn(e); }
  };

  return (
    <div className="px-5 py-4 space-y-3">
      <div>
        <div className="text-xs text-gray-300 mb-0.5">Empresa</div>
        <div className="text-white font-bold">{evento.empresaNombre}</div>
      </div>
      {/* Nota */}
      <div>
        <div className="text-xs text-gray-300 mb-1">Nota</div>
        <textarea value={nota} onChange={e=>setNota(e.target.value)} rows={3}
          className="w-full border border-white/10 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-teal-500 resize-none" style={{background:"#1e2433"}}/>
      </div>
      {/* Fecha y hora */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <div className="text-xs text-gray-300 mb-1">Fecha</div>
          <input type="date" value={fecha} onChange={e=>setFecha(e.target.value)}
            className="w-full border border-white/10 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-teal-500" style={{background:"#1e2433"}}/>
        </div>
        <div>
          <div className="text-xs text-gray-300 mb-1">Hora</div>
          <input type="time" value={hora} onChange={e=>setHora(e.target.value)}
            className="w-full border border-white/10 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-teal-500" style={{background:"#1e2433"}}/>
        </div>
      </div>
      {/* Guardar */}
      <div className="flex gap-2 justify-end">
        <button onClick={onClose} className="px-3 py-1.5 text-xs text-zinc-400 hover:text-white transition-colors">Cancelar</button>
        <button onClick={guardar} disabled={guardando}
          className="px-4 py-1.5 text-xs bg-teal-500 hover:bg-orange-500 text-black font-bold rounded-xl disabled:opacity-50 transition-all">
          {guardando ? "Guardando..." : "Guardar cambios"}
        </button>
      </div>
      {/* Toggle completado + eliminar */}
      <div className="flex items-center justify-between pt-2 border-t border-white/5">
        <button onClick={toggleCompletado}
          className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-medium transition-all ${
            evento.completado
              ? "bg-green-500/15 text-green-400 hover:bg-green-500/25"
              : "bg-zinc-800 text-zinc-400 hover:text-green-400 hover:bg-green-500/10"
          }`}>
          {evento.completado ? "✅ Completado" : "○ Marcar completado"}
        </button>
        <button onClick={eliminar} className="px-3 py-1.5 text-xs text-red-400 hover:bg-red-500/10 rounded-xl transition-all">
          🗑 Eliminar
        </button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────
// VIEW: CALENDARIO
// ─────────────────────────────────────────────
function CalendarioView({ empresas, userId }) {
  const hoy = new Date();
  const [año, setAño] = useState(hoy.getFullYear());
  const [mes, setMes] = useState(hoy.getMonth());
  const [vistaCalendario, setVistaCalendario] = useState("mes");
  const [semanaBase, setSemanaBase] = useState(() => {
    const d = new Date(); d.setHours(0,0,0,0);
    d.setDate(d.getDate() - d.getDay() + 1);
    return d;
  });
  const [interacciones, setInteracciones] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modalEvento, setModalEvento] = useState(null);
  const [modalDia, setModalDia] = useState(null); // { dia, eventos }
  // Modal nuevo recordatorio
  const [modalNuevo, setModalNuevo] = useState(null); // { fecha: Date }
  const [nuevoEmpresaId, setNuevoEmpresaId] = useState("");
  const [nuevaNota, setNuevaNota] = useState("");
  const [nuevaHora, setNuevaHora] = useState("09:00");
  const [guardando, setGuardando] = useState(false);
  const [busqEmpresa, setBusqEmpresa] = useState("");

  const abrirNuevo = (fecha) => {
    setModalNuevo({ fecha });
    setNuevoEmpresaId("");
    setNuevaNota("");
    setNuevaHora("09:00");
    setBusqEmpresa("");
  };

  const guardarRecordatorio = async () => {
    if (!nuevoEmpresaId || !nuevaNota.trim()) return;
    setGuardando(true);
    try {
      const fecha = modalNuevo.fecha;
      const [hh, mm] = nuevaHora.split(":").map(Number);
      const fechaProg = new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate(), hh, mm, 0).toISOString();
      const body = {
        empresa_id: parseInt(nuevoEmpresaId),
        tipo: "recordatorio",
        nota: nuevaNota.trim(),
        es_recordatorio: true,
        completado: false,
        fecha_programada: fechaProg,
      };
      const data = await apiFetch("/api/interacciones", { method: "POST", body });
      const nueva = Array.isArray(data) ? data[0] : data;
      if (nueva?.id) {
        const empresa = empresas.find(e => e.id === parseInt(nuevoEmpresaId));
        setInteracciones(prev => [...prev, { ...nueva, empresaNombre: empresa?.nombre || "", empresaEstatus: empresa?.estatus || "" }]);
      }
      setModalNuevo(null);
      window.dispatchEvent(new CustomEvent("agata:recordatorio_creado"));
    } catch(e) { console.warn(e); }
    setGuardando(false);
  };

  const empresasFiltradas = useMemo(() =>
    busqEmpresa.trim()
      ? empresas.filter(e => e.nombre?.toLowerCase().includes(busqEmpresa.toLowerCase())).slice(0, 8)
      : empresas.slice(0, 8),
    [empresas, busqEmpresa]
  );

  // Cargar todas las interacciones con recordatorio
  useEffect(() => {
    const cargar = async () => {
      setLoading(true);
      try {
        // Una sola llamada para todos los recordatorios de todas las empresas
        const data = await apiFetch('/api/recordatorios-pendientes');
        setInteracciones(Array.isArray(data) ? data : []);
      } catch(e) { console.warn(e); }
      setLoading(false);
    };
    if (empresas.length > 0) cargar();
    else setLoading(false);
  }, [empresas]);

  const DIAS = ["Lun","Mar","Mié","Jue","Vie","Sáb","Dom"];
  const MESES = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];

  const eventosEnFecha = (fecha) => {
    const d = fecha.toDateString();
    return interacciones.filter(i => {
      if (userId && i.user_id && i.user_id !== userId) return false;
      return new Date(i.fecha_programada).toDateString() === d;
    });
  };

  const colorEvento = (ev) => {
    if (ev.completado) return { bg: "rgba(34,197,94,0.15)", border: "rgba(34,197,94,0.4)", text: "#4ade80" };
    const f = new Date(ev.fecha_programada);
    if (f < new Date()) return { bg: "rgba(226,75,74,0.15)", border: "rgba(226,75,74,0.4)", text: "#f87171" };
    return { bg: "rgba(8,145,178,0.15)", border: "rgba(8,145,178,0.4)", text: "#22d3ee" };
  };

  const fmtHora = iso => new Date(iso).toLocaleTimeString("es-MX", { hour:"2-digit", minute:"2-digit", hour12:true });

  // ── VISTA MES ──
  const renderMes = () => {
    const primerDia = new Date(año, mes, 1);
    const ultimoDia = new Date(año, mes + 1, 0);
    const inicioGrid = new Date(primerDia);
    // Ajustar para que empiece en lunes
    const diaSemana = (primerDia.getDay() + 6) % 7;
    inicioGrid.setDate(inicioGrid.getDate() - diaSemana);

    const dias = [];
    const cursor = new Date(inicioGrid);
    while (cursor <= ultimoDia || dias.length % 7 !== 0 || dias.length < 35) {
      dias.push(new Date(cursor));
      cursor.setDate(cursor.getDate() + 1);
      if (dias.length >= 42) break;
    }

    return (
      <div>
        {/* Encabezados días */}
        <div className="grid grid-cols-7 mb-1">
          {DIAS.map(d => (
            <div key={d} className="text-center text-xs font-semibold text-zinc-500 uppercase tracking-wider py-2">{d}</div>
          ))}
        </div>
        {/* Celdas */}
        <div className="grid grid-cols-7 gap-px bg-zinc-800/40 rounded-xl overflow-hidden border border-zinc-800/40">
          {dias.map((dia, i) => {
            const esMesActual = dia.getMonth() === mes;
            const esHoy = dia.toDateString() === hoy.toDateString();
            const eventos = eventosEnFecha(dia);
            return (
              <div key={i}
                onClick={() => esMesActual && eventos.length === 0 && abrirNuevo(dia)}
                className={`bg-zinc-900 min-h-24 p-2 flex flex-col gap-1 ${!esMesActual ? "opacity-30" : "cursor-pointer hover:bg-teal-50/60 transition-colors"}`}>
                <div className="flex items-center justify-between mb-1">
                  <button
                    onClick={e => { e.stopPropagation(); esMesActual && abrirNuevo(dia); }}
                    className={`w-5 h-5 flex items-center justify-center rounded hover:text-teal-400 hover:bg-zinc-700 transition-all text-xs font-bold ${esMesActual ? "text-gray-600" : "invisible"}`}
                    title="Agregar recordatorio">+</button>
                  <div className={`w-7 h-7 flex items-center justify-center rounded-full text-xs font-bold ${
                    esHoy ? "bg-teal-500 text-black" : "text-gray-400"
                  }`}>{dia.getDate()}</div>
                </div>
                {eventos.slice(0, 3).map((ev, j) => {
                  const c = colorEvento(ev);
                  return (
                    <button key={j} onClick={e => { e.stopPropagation(); setModalEvento(ev); }}
                      className="text-left px-1.5 py-0.5 rounded text-xs truncate w-full transition-opacity hover:opacity-80"
                      style={{ background: c.bg, border: `1px solid ${c.border}`, color: c.text }}>
                      {fmtHora(ev.fecha_programada)} {ev.empresaNombre}
                    </button>
                  );
                })}
                {eventos.length > 3 && (
                  <button onClick={e => { e.stopPropagation(); setModalDia({ dia, eventos }); }}
                    className="text-xs text-teal-400/70 hover:text-teal-400 px-1 text-left transition-colors">
                    +{eventos.length - 3} más →
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  // ── VISTA SEMANA ──
  const renderSemana = () => {
    const dias = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(semanaBase);
      d.setDate(d.getDate() + i);
      return d;
    });
    const horas = Array.from({ length: 13 }, (_, i) => i + 8); // 8am - 8pm

    return (
      <div className="overflow-x-auto">
        <div style={{ minWidth: "640px" }}>
          {/* Header días */}
          <div className="grid gap-px mb-1" style={{ gridTemplateColumns: "56px repeat(7, 1fr)" }}>
            <div/>
            {dias.map((d, i) => {
              const esHoy = d.toDateString() === hoy.toDateString();
              return (
                <div key={i} className="text-center py-2">
                  <div className="text-xs text-gray-300 uppercase tracking-wider">{DIAS[i]}</div>
                  <div className={`w-8 h-8 mx-auto flex items-center justify-center rounded-full text-sm font-bold mt-0.5 ${esHoy ? "bg-teal-500 text-black" : "text-gray-300"}`}>
                    {d.getDate()}
                  </div>
                </div>
              );
            })}
          </div>
          {/* Grid horas */}
          <div className="border border-zinc-800/40 rounded-xl overflow-hidden">
            {horas.map(hora => (
              <div key={hora} className="grid gap-px bg-zinc-800/30" style={{ gridTemplateColumns: "56px repeat(7, 1fr)" }}>
                <div className="bg-zinc-900 text-xs text-gray-300 px-2 py-2 text-right leading-none">{hora}:00</div>
                {dias.map((dia, di) => {
                  const eventosHora = interacciones.filter(i => {
                    const f = new Date(i.fecha_programada);
                    return f.toDateString() === dia.toDateString() && f.getHours() === hora;
                  });
                  return (
                    <div key={di} className="bg-zinc-900 min-h-10 p-0.5 space-y-0.5 group relative">
                      {eventosHora.map((ev, j) => {
                        const c = colorEvento(ev);
                        return (
                          <button key={j} onClick={() => setModalEvento(ev)}
                            className="w-full text-left px-1.5 py-0.5 rounded text-xs leading-tight truncate hover:opacity-80 transition-opacity"
                            style={{ background: c.bg, border: `1px solid ${c.border}`, color: c.text }}>
                            {ev.empresaNombre}
                          </button>
                        );
                      })}
                      {eventosHora.length === 0 && (
                        <button onClick={() => {
                          const f = new Date(dia);
                          f.setHours(hora, 0, 0, 0);
                          abrirNuevo(f);
                          setNuevaHora(`${hora.toString().padStart(2,"0")}:00`);
                        }}
                          className="w-full h-full absolute inset-0 flex items-center justify-center text-zinc-700 hover:text-teal-400 transition-all text-xs font-bold">
                          +
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  };

  const navMes = (dir) => {
    let nm = mes + dir, na = año;
    if (nm < 0) { nm = 11; na--; }
    if (nm > 11) { nm = 0; na++; }
    setMes(nm); setAño(na);
  };

  const navSemana = (dir) => {
    const d = new Date(semanaBase);
    d.setDate(d.getDate() + dir * 7);
    setSemanaBase(d);
  };

  const totalEventos = interacciones.length;
  const pendientes = interacciones.filter(i => !i.completado && new Date(i.fecha_programada) >= hoy).length;
  const vencidos = interacciones.filter(i => !i.completado && new Date(i.fecha_programada) < hoy).length;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-3xl font-black text-white tracking-tight">Calendario</h1>
          <div className="flex items-center gap-3 mt-1 flex-wrap">
            {vencidos > 0 && <span className="text-xs px-2 py-0.5 rounded-full" style={{background:"rgba(226,75,74,0.15)",color:"#f87171"}}>⚠️ {vencidos} vencido{vencidos>1?"s":""}</span>}
            {pendientes > 0 && <span className="text-xs px-2 py-0.5 rounded-full" style={{background:"rgba(8,145,178,0.15)",color:"#22d3ee"}}>⏰ {pendientes} próximo{pendientes>1?"s":""}</span>}
            <span className="text-xs text-gray-300">{totalEventos} recordatorios totales</span>
          </div>
        </div>
        {/* Switcher vista */}
        <div className="flex items-center gap-2">
          <div className="flex border border-zinc-700/60 rounded-xl overflow-hidden text-xs">
            <button onClick={()=>setVistaCalendario("mes")} className={`px-3 py-1.5 transition-colors ${vistaCalendario==="mes"?"bg-zinc-700 text-white":"text-zinc-500 hover:text-gray-300"}`}>Mes</button>
            <button onClick={()=>setVistaCalendario("semana")} className={`px-3 py-1.5 transition-colors ${vistaCalendario==="semana"?"bg-zinc-700 text-white":"text-zinc-500 hover:text-gray-300"}`}>Semana</button>
          </div>
        </div>
      </div>

      {/* Controles de navegación */}
      <div className="flex items-center justify-between">
        <button onClick={()=>vistaCalendario==="mes"?navMes(-1):navSemana(-1)}
          className="w-8 h-8 flex items-center justify-center rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-white transition-all">‹</button>
        <div className="text-center">
          {vistaCalendario === "mes" ? (
            <div className="text-base font-bold text-white">{MESES[mes]} {año}</div>
          ) : (
            <div className="text-base font-bold text-white">
              {semanaBase.toLocaleDateString("es-MX",{day:"numeric",month:"short"})} – {new Date(semanaBase.getTime()+6*86400000).toLocaleDateString("es-MX",{day:"numeric",month:"short",year:"numeric"})}
            </div>
          )}
        </div>
        <button onClick={()=>vistaCalendario==="mes"?navMes(1):navSemana(1)}
          className="w-8 h-8 flex items-center justify-center rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-white transition-all">›</button>
      </div>

      {/* Leyenda */}
      <div className="flex items-center gap-4 text-xs">
        <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-orange-500/70"/><span className="text-gray-500">Pendiente</span></span>
        <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-red-400/70"/><span className="text-gray-500">Vencido</span></span>
        <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-green-400/70"/><span className="text-gray-500">Completado</span></span>
      </div>

      {/* Calendario */}
      {loading ? (
        <div className="flex items-center gap-2 py-12 justify-center">
          <div className="w-2 h-2 rounded-full bg-teal-500 animate-pulse"/>
          <span className="text-zinc-500 text-sm">Cargando recordatorios...</span>
        </div>
      ) : (
        vistaCalendario === "mes" ? renderMes() : renderSemana()
      )}

      {/* Modal día completo */}
      {modalDia && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={()=>setModalDia(null)}>
          <div className="bg-zinc-900 border border-zinc-700/60 rounded-2xl w-full max-w-sm shadow-2xl max-h-[80vh] flex flex-col" onClick={e=>e.stopPropagation()}>
            <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between">
              <div>
                <div className="text-white font-bold">{modalDia.dia.toLocaleDateString("es-MX",{weekday:"long",day:"numeric",month:"long"})}</div>
                <div className="text-xs text-gray-300 mt-0.5">{modalDia.eventos.length} recordatorios</div>
              </div>
              <div className="flex items-center gap-2">
                <button onClick={()=>{setModalDia(null); abrirNuevo(modalDia.dia);}}
                  className="text-xs text-teal-400 hover:text-teal-300 transition-colors">+ Agregar</button>
                <button onClick={()=>setModalDia(null)} className="text-zinc-500 hover:text-white text-xl ml-2">×</button>
              </div>
            </div>
            <div className="overflow-y-auto divide-y divide-zinc-800/50">
              {modalDia.eventos.map((ev, i) => {
                const c = colorEvento(ev);
                return (
                  <button key={i} onClick={()=>{ setModalDia(null); setModalEvento(ev); }}
                    className="w-full text-left px-5 py-3 hover:bg-zinc-800/40 transition-colors">
                    <div className="flex items-center gap-2 mb-0.5">
                      <span className="text-xs font-medium" style={{color: c.text}}>{fmtHora(ev.fecha_programada)}</span>
                      {ev.completado && <span className="text-xs text-green-400">✅</span>}
                    </div>
                    <div className="text-sm text-white font-medium truncate">{ev.empresaNombre}</div>
                    <div className="text-xs text-gray-300 truncate mt-0.5">{ev.nota}</div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Modal evento */}
      {modalEvento && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={()=>setModalEvento(null)}>
          <div className="bg-zinc-900 border border-zinc-700/60 rounded-2xl w-full max-w-sm shadow-2xl" onClick={e=>e.stopPropagation()}>
            <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between">
              <div className="text-xs text-gray-300 uppercase tracking-wider">⏰ Recordatorio</div>
              <button onClick={()=>setModalEvento(null)} className="text-zinc-500 hover:text-white text-xl">×</button>
            </div>
            <ModalEventoEditable
              evento={modalEvento}
              onClose={() => setModalEvento(null)}
              onUpdate={(ev) => {
                setInteracciones(prev => prev.map(i => i.id === ev.id ? { ...i, ...ev } : i));
                setModalEvento(null);
              }}
              onDelete={(id) => {
                setInteracciones(prev => prev.filter(i => i.id !== id));
                setModalEvento(null);
              }}
            />
          </div>
        </div>
      )}
      {/* Modal nuevo recordatorio */}
      {modalNuevo && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={()=>setModalNuevo(null)}>
          <div className="bg-zinc-900 border border-zinc-700/60 rounded-2xl w-full max-w-md shadow-2xl" onClick={e=>e.stopPropagation()}>
            <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between">
              <div>
                <div className="text-white font-bold">⏰ Nuevo recordatorio</div>
                <div className="text-zinc-500 text-xs mt-0.5">
                  {modalNuevo.fecha.toLocaleDateString("es-MX",{weekday:"long",day:"numeric",month:"long",year:"numeric"})}
                </div>
              </div>
              <button onClick={()=>setModalNuevo(null)} className="text-zinc-500 hover:text-white text-xl">×</button>
            </div>
            <div className="px-5 py-4 space-y-4">
              {/* Selector empresa */}
              <div>
                <label className="text-xs text-gray-300 block mb-1.5">Empresa *</label>
                <input
                  value={busqEmpresa}
                  onChange={e => { setBusqEmpresa(e.target.value); setNuevoEmpresaId(""); }}
                  placeholder="Buscar empresa..."
                  className="w-full border border-white/10 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-teal-500 mb-1.5" style={{background:"#1e2433"}}/>
                {empresasFiltradas.length > 0 && !nuevoEmpresaId && (
                  <div className="border border-white/10 rounded-xl overflow-hidden max-h-40 overflow-y-auto" style={{background:"#1e2433"}}>
                    {empresasFiltradas.map(e => (
                      <button key={e.id} onClick={() => { setNuevoEmpresaId(String(e.id)); setBusqEmpresa(e.nombre); }}
                        className="w-full text-left px-3 py-2 text-sm text-zinc-300 hover:bg-zinc-700 hover:text-white transition-colors border-b border-zinc-700/50 last:border-0">
                        {e.nombre}
                        <span className="text-xs text-gray-300 ml-2">{e.sector}</span>
                      </button>
                    ))}
                  </div>
                )}
                {nuevoEmpresaId && (
                  <div className="flex items-center gap-2 px-3 py-1.5 bg-teal-500/10 border border-teal-500/30 rounded-xl">
                    <span className="text-xs text-teal-400 font-medium">✓ {busqEmpresa}</span>
                    <button onClick={() => { setNuevoEmpresaId(""); setBusqEmpresa(""); }} className="ml-auto text-zinc-500 hover:text-white text-xs">×</button>
                  </div>
                )}
              </div>
              {/* Hora */}
              <div>
                <label className="text-xs text-gray-300 block mb-1.5">Hora</label>
                <input type="time" value={nuevaHora} onChange={e=>setNuevaHora(e.target.value)}
                  className="border border-white/10 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-teal-500" style={{background:"#1e2433"}}/>
              </div>
              {/* Nota */}
              <div>
                <label className="text-xs text-gray-300 block mb-1.5">Nota / descripción *</label>
                <textarea value={nuevaNota} onChange={e=>setNuevaNota(e.target.value)}
                  placeholder="¿De qué trata este recordatorio?"
                  rows={3}
                  className="w-full border border-white/10 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-teal-500 resize-none" style={{background:"#1e2433"}}/>
              </div>
            </div>
            <div className="px-5 py-4 border-t border-zinc-800 flex gap-3 justify-end">
              <button onClick={()=>setModalNuevo(null)} className="px-4 py-2 text-sm text-zinc-400 hover:text-white transition-colors">Cancelar</button>
              <button
                onClick={guardarRecordatorio}
                disabled={!nuevoEmpresaId || !nuevaNota.trim() || guardando}
                className="px-5 py-2 text-sm bg-teal-500 hover:bg-orange-500 disabled:opacity-40 text-black font-bold rounded-xl transition-all">
                {guardando ? "Guardando..." : "Guardar recordatorio"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// VIEW: REPORTE SEMANAL PDF
// ─────────────────────────────────────────────
function ReporteView({ empresas }) {
  const [generando, setGenerando] = useState(false);
  const [resumen, setResumen] = useState(null);
  const [error, setError] = useState("");
  const [periodo, setPeriodo] = useState("semana"); // semana | mes

  const hoy = new Date();
  const inicioSemana = new Date(hoy); inicioSemana.setDate(hoy.getDate() - 7);
  const inicioMes = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
  const inicio = periodo === "semana" ? inicioSemana : inicioMes;

  // Estadísticas locales (sin costo de API)
  const stats = useMemo(() => {
    const clasesCount = { A: 0, B: 0, C: 0, sin: 0 };
    const fxCount = { inbound: 0, outbound: 0, mixto: 0, sin: 0 };
    empresas.forEach(e => {
      const c = CLASIFICACION_ABC(e);
      if (c) clasesCount[c.clase]++;
      else clasesCount.sin++;
      const fx = e.analisis?.perfil_fx;
      if (fx) fxCount[fx]++;
      else fxCount.sin++;
    });
    return {
      total: empresas.length,
      calientes: empresas.filter(e => e.estatus === "caliente").length,
      frios: empresas.filter(e => e.estatus === "frio").length,
      contactados: empresas.filter(e => e.estatus === "contactado").length,
      descartados: empresas.filter(e => e.estatus === "descartado").length,
      conScore: empresas.filter(e => e.score !== null).length,
      avgScore: empresas.filter(e => e.score !== null).length
        ? Math.round(empresas.filter(e => e.score !== null).reduce((a, e) => a + e.score, 0) / empresas.filter(e => e.score !== null).length)
        : null,
      claseA: clasesCount.A, claseB: clasesCount.B, claseC: clasesCount.C,
      fxInbound: fxCount.inbound, fxOutbound: fxCount.outbound, fxMixto: fxCount.mixto,
      top5: [...empresas].filter(e => e.score !== null).sort((a, b) => b.score - a.score).slice(0, 5),
    };
  }, [empresas]);

  const generarResumenIA = async () => {
    setGenerando(true); setError(""); setResumen(null);
    try {
      const top5txt = stats.top5.map((e, i) =>
        `${i+1}. ${e.nombre} — Score: ${e.score} | Clase: ${CLASIFICACION_ABC(e)?.clase || "—"} | FX: ${e.analisis?.perfil_fx || "sin análisis"} | Estatus: ${e.estatus}`
      ).join("\n");

      const prompt = `Eres analista de prospección para Xending Global Payments, fintech mexicana de divisas USD/MXN.
Genera un reporte ejecutivo breve del pipeline comercial para el período: ${periodo === "semana" ? "última semana" : "mes actual"}.

DATOS DEL PIPELINE:
- Total empresas: ${stats.total}
- Calientes: ${stats.calientes} | Contactados: ${stats.contactados} | Fríos: ${stats.frios} | Descartados: ${stats.descartados}
- Score promedio IA: ${stats.avgScore ?? "N/A"}
- Clase A: ${stats.claseA} | Clase B: ${stats.claseB} | Clase C: ${stats.claseC}
- Perfil FX Inbound: ${stats.fxInbound} | Outbound: ${stats.fxOutbound} | Mixto: ${stats.fxMixto}

TOP 5 PROSPECTOS:
${top5txt}

Genera un reporte ejecutivo en español con estas secciones:
1. Resumen ejecutivo (2-3 oraciones)
2. Highlights del pipeline (3-4 puntos clave)
3. Oportunidades FX prioritarias (inbound vs outbound)
4. Recomendaciones de acción (3 acciones concretas)
5. Perspectiva para la próxima semana

Sé conciso, orientado a acción y relevante para un asesor de divisas.`;

      const res = await fetch(`${BACKEND_URL}/api/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(getToken() ? { "Authorization": `Bearer ${getToken()}` } : {}) },
        body: JSON.stringify({
          model: "claude-haiku-4-5-20251001",
          max_tokens: 700,
          messages: [{ role: "user", content: prompt }],
        }),
      });
      const data = await res.json();
      const textBlock = (data.content || []).filter(b => b.type === "text").pop();
      if (textBlock?.text) setResumen(textBlock.text);
      else throw new Error("Sin respuesta");
    } catch(e) {
      setError("No se pudo generar el resumen. Intenta de nuevo.");
    }
    setGenerando(false);
  };

  const exportarPDF = () => {
    const fechaStr = hoy.toLocaleDateString("es-MX", { day:"numeric", month:"long", year:"numeric" });
    const top5rows = stats.top5.map((e, i) => {
      const clase = CLASIFICACION_ABC(e)?.clase || "—";
      const fx = e.analisis?.perfil_fx || "—";
      return `<tr>
        <td>${i+1}. ${e.nombre}</td>
        <td style="text-align:center">${e.score}</td>
        <td style="text-align:center">${clase}</td>
        <td style="text-align:center">${fx}</td>
        <td style="text-align:center">${e.estatus}</td>
      </tr>`;
    }).join("");

    const resumenHtml = resumen
      ? resumen.split("\n").map(l => l.trim()
          ? (l.match(/^\d\./) ? `<p style="font-weight:bold;margin:8px 0 4px">${l}</p>` : `<p style="margin:3px 0">${l}</p>`)
          : "<br/>"
        ).join("")
      : "<p style='color:#888'>No se generó análisis IA en este reporte.</p>";

    const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8"/>
<title>Reporte Ágata — ${fechaStr}</title>
<style>
  @page { size: A4; margin: 18mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, sans-serif; font-size: 10px; color: #1a1a1a; margin: 0; }
  .header { background: #0f0f0f; color: #0891b2; padding: 14px 18px; margin-bottom: 20px; }
  .header h1 { margin: 0; font-size: 20px; }
  .header p { margin: 4px 0 0; color: #aaa; font-size: 9px; }
  .section-title { font-size: 12px; font-weight: bold; color: #1a1a1a; border-bottom: 2px solid #0891b2; padding-bottom: 4px; margin: 16px 0 10px; }
  .stats-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 16px; }
  .stat-card { background: #f5f5f5; border-radius: 6px; padding: 10px; text-align: center; }
  .stat-card .val { font-size: 22px; font-weight: bold; color: #0f0f0f; }
  .stat-card .lbl { font-size: 8px; color: #666; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; font-size: 9px; }
  th { background: #f0f0f0; padding: 5px 8px; text-align: left; font-weight: bold; }
  td { padding: 4px 8px; border-bottom: 1px solid #eee; }
  .analisis { background: #fafafa; border: 1px solid #eee; border-radius: 6px; padding: 12px; font-size: 9.5px; line-height: 1.6; }
  .footer { margin-top: 20px; text-align: center; font-size: 8px; color: #aaa; border-top: 1px solid #eee; padding-top: 8px; }
</style>
</head>
<body>
<div class="header">
  <h1>ÁGATA ProspectorCRM</h1>
  <p>Reporte ${periodo === "semana" ? "semanal" : "mensual"} · ${fechaStr} &nbsp;·&nbsp; Xending Global Payments — Fernando Arroyo C.</p>
</div>

<div class="section-title">Resumen del Pipeline</div>
<div class="stats-grid">
  <div class="stat-card"><div class="val">${stats.total}</div><div class="lbl">Total empresas</div></div>
  <div class="stat-card"><div class="val" style="color:#ea580c">${stats.calientes}</div><div class="lbl">Calientes 🔥</div></div>
  <div class="stat-card"><div class="val" style="color:#16a34a">${stats.claseA}</div><div class="lbl">Clase A ⭐</div></div>
  <div class="stat-card"><div class="val" style="color:#0e7490">${stats.avgScore ?? "—"}</div><div class="lbl">Score promedio</div></div>
  <div class="stat-card"><div class="val" style="color:#0891b2">${stats.fxInbound}</div><div class="lbl">FX Inbound 📥</div></div>
  <div class="stat-card"><div class="val" style="color:#7c3aed">${stats.fxOutbound}</div><div class="lbl">FX Outbound 📤</div></div>
</div>

<div class="section-title">Top 5 Prospectos por Score IA</div>
<table>
  <thead><tr><th>Empresa</th><th>Score</th><th>Clase</th><th>FX</th><th>Estatus</th></tr></thead>
  <tbody>${top5rows}</tbody>
</table>

<div class="section-title">Análisis IA del Pipeline</div>
<div class="analisis">${resumenHtml}</div>

<div class="footer">Generado por Ágata CRM · ${new Date().toLocaleString("es-MX")} · Xending Global Payments</div>
</body>
</html>`;

    const win = window.open("", "_blank");
    win.document.write(html);
    win.document.close();
    win.onload = () => { win.focus(); win.print(); };
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-3xl font-black text-white tracking-tight">Reporte</h1>
          <p className="text-zinc-500 text-sm mt-0.5">Resumen ejecutivo de tu pipeline · generación manual</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex border border-zinc-700/60 rounded-xl overflow-hidden text-xs">
            <button onClick={()=>setPeriodo("semana")} className={`px-3 py-1.5 transition-colors ${periodo==="semana"?"bg-zinc-700 text-white":"text-zinc-500 hover:text-gray-300"}`}>Semana</button>
            <button onClick={()=>setPeriodo("mes")} className={`px-3 py-1.5 transition-colors ${periodo==="mes"?"bg-zinc-700 text-white":"text-zinc-500 hover:text-gray-300"}`}>Mes</button>
          </div>
        </div>
      </div>

      {/* Stats cards */}
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-3">
        {[
          { label: "Total", val: stats.total, color: "text-white" },
          { label: "Calientes 🔥", val: stats.calientes, color: "text-orange-400" },
          { label: "Clase A ⭐", val: stats.claseA, color: "text-green-400" },
          { label: "Score prom.", val: stats.avgScore ?? "—", color: "text-teal-400" },
          { label: "FX Inbound 📥", val: stats.fxInbound, color: "text-teal-400" },
          { label: "FX Outbound 📤", val: stats.fxOutbound, color: "text-blue-400" },
        ].map(({label, val, color}) => (
          <div key={label} className="rounded-2xl border border-white/5 p-4 text-center" style={{background:"#1e2433"}}>
            <div className={`text-2xl font-black ${color}`}>{val}</div>
            <div className="text-xs text-gray-300 mt-1">{label}</div>
          </div>
        ))}
      </div>

      {/* Top 5 */}
      <div className="rounded-2xl border border-white/5 p-5" style={{background:"#1e2433"}}>
        <h2 className="text-sm font-semibold text-zinc-400 uppercase tracking-wider mb-4">Top 5 prospectos por score</h2>
        <div className="space-y-2">
          {stats.top5.map((e, i) => {
            const clase = CLASIFICACION_ABC(e);
            return (
              <div key={e.id} className="flex items-center gap-3 px-3 py-2.5 bg-zinc-800/40 rounded-xl">
                <div className="text-xs text-gray-300 font-bold w-5">#{i+1}</div>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium truncate" style={{color:"#5ecbd8"}}>{e.nombre}</div>
                  <div className="text-xs text-gray-300">{e.sector} · {e.estado || "—"}</div>
                </div>
                {clase && <ClasificacionBadge empresa={e}/>}
                <ScorePill score={e.score}/>
                <EstatusBadge estatus={e.estatus}/>
              </div>
            );
          })}
        </div>
      </div>

      {/* Generador IA */}
      <div className="rounded-2xl border border-white/5 p-5 space-y-4" style={{background:"#1e2433"}}>
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-white">🤖 Análisis IA del pipeline</h2>
            <p className="text-xs text-gray-300 mt-0.5">~$0.02 USD por generación · solo cuando lo solicites</p>
          </div>
          <button onClick={generarResumenIA} disabled={generando}
            className="px-5 py-2.5 text-sm bg-teal-500 hover:bg-orange-500 disabled:opacity-50 text-black font-bold rounded-xl transition-all">
            {generando ? "⏳ Analizando..." : "✨ Generar análisis"}
          </button>
        </div>
        {error && <p className="text-xs text-red-400">{error}</p>}
        {resumen && (
          <div className="bg-zinc-800/40 border border-zinc-700/40 rounded-xl p-4">
            <pre className="text-sm text-zinc-300 whitespace-pre-wrap font-sans leading-relaxed">{resumen}</pre>
          </div>
        )}
      </div>

      {/* Exportar PDF */}
      <div className="rounded-2xl border border-white/5 p-5" style={{background:"#1e2433"}}>
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-white">📄 Exportar PDF</h2>
            <p className="text-xs text-gray-300 mt-0.5">Genera el reporte en PDF con estadísticas{resumen ? " + análisis IA" : " (sin análisis IA — genera primero si lo deseas)"}</p>
          </div>
          <button onClick={exportarPDF}
            className="px-5 py-2.5 text-sm bg-zinc-700 hover:bg-zinc-600 text-white font-bold rounded-xl transition-all">
            ↓ Descargar PDF
          </button>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────
// PIPELINE KANBAN VIEW
// ─────────────────────────────────────────────
function KanbanCard({ empresa, onCambiarEtapa, onAbrirModal }) {
  const [interacciones, setInteracciones] = useState(null);
  useEffect(() => {
    if (!empresa.id) return;
    apiFetch(`/api/interacciones/${empresa.id}`)
      .then(data => setInteracciones(Array.isArray(data) ? data : []))
      .catch(() => setInteracciones([]));
  }, [empresa.id]);
  const recordatoriosPendientes = (interacciones||[]).filter(i=>i.es_recordatorio&&!i.completado&&i.fecha_programada);
  const proxRec = recordatoriosPendientes.sort((a,b)=>new Date(a.fecha_programada)-new Date(b.fecha_programada))[0];
  const diasSin = () => {
    if (!interacciones||interacciones.length===0) return null;
    const ult = interacciones.find(i=>!i.es_recordatorio);
    if (!ult) return null;
    return Math.floor((new Date()-new Date(ult.fecha))/(1000*60*60*24));
  };
  const dias = diasSin();
  const alerta = dias!==null && dias>=7;
  const cfg = ESTATUS_CFG[empresa.estatus]||ESTATUS_CFG.frio;
  const sc = empresa.score;
  const scColor = sc>=65?"#639922":sc>=35?"#BA7517":sc!==null?"#E24B4A":null;
  return (
    <div className="bg-zinc-900/80 border border-zinc-800/60 rounded-xl p-3 mb-2 hover:border-zinc-600/60 hover:bg-zinc-800/40 transition-all"
      style={alerta?{borderColor:"rgba(226,75,74,0.4)"}:{}}>
      <div className="cursor-pointer mb-2" onClick={()=>onAbrirModal(empresa)}>
        <div className="text-xs font-semibold text-white leading-snug truncate">{empresa.nombre}</div>
        <div className="text-xs text-gray-300 mt-0.5 truncate">{empresa.sector}{empresa.estado?` · ${empresa.estado}`:""}</div>
      </div>
      <div className="flex items-center gap-1.5 mb-2 flex-wrap">
        <span className="text-xs px-1.5 py-0.5 rounded-md border" style={{background:cfg.bg,borderColor:cfg.border,color:cfg.text}}>{cfg.emoji} {cfg.label}</span>
        {empresa.analisis?.riesgo_legal && <span title="Alerta riesgo legal" className="text-xs px-1.5 py-0.5 rounded-md font-medium" style={{background:"rgba(239,68,68,0.15)",color:"#f87171"}}>🚨 Riesgo</span>}
        {sc!==null&&scColor&&<span className="text-xs px-1.5 py-0.5 rounded-md font-medium" style={{background:scColor+"18",color:scColor}}>{sc}</span>}
      </div>
      {proxRec&&<div className="text-xs text-teal-400 bg-teal-500/10 rounded-lg px-2 py-1 mb-2 truncate">⏰ {new Date(proxRec.fecha_programada).toLocaleString("es-MX",{day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit",hour12:true})}</div>}
      {alerta&&<div className="text-xs text-red-400 bg-red-500/10 rounded-lg px-2 py-1 mb-2">⚠️ {dias} días sin actividad</div>}
      {dias!==null&&!alerta&&<div className="text-xs text-gray-400 mb-2">{dias===0?"Hoy":dias===1?"Hace 1 día":`Hace ${dias} días`}</div>}
      <select value={empresa.etapa||"sin_contactar"}
        onChange={e=>{e.stopPropagation();onCambiarEtapa(empresa,e.target.value);}}
        onClick={e=>e.stopPropagation()}
        className="w-full text-xs border border-white/10 rounded-lg px-2 py-1.5 text-zinc-400 focus:outline-none focus:border-teal-500 cursor-pointer" style={{background:"#1e2433"}}>
        {ETAPAS.map(et=><option key={et.key} value={et.key}>{et.label}</option>)}
      </select>
    </div>
  );
}

function PipelineView({ empresas, setEmpresas, onAbrirModal, userId }) {
  const [busqueda, setBusqueda] = useState("");
  const [verTodo, setVerTodo] = useState(false);
  const cambiarEtapa = async (empresa, nuevaEtapa) => {
    try {
      await apiFetch(`/api/empresas/${empresa.id}`, { method: "PUT", body: { etapa: nuevaEtapa } });
      registrarCambio(empresa.id, 'etapa', empresa.etapa || 'sin_contactar', nuevaEtapa);
      setEmpresas(prev => prev.map(e => e.id===empresa.id ? {...e, etapa:nuevaEtapa} : e));
    } catch(e) { console.warn(e); }
  };
  // Filtrar por usuario: mostrar asignadas al usuario actual + sin asignar. Toggle para ver todo.
  const empresasFiltradas = verTodo || !userId
    ? empresas
    : empresas.filter(e => e.asignado_a === userId || !e.asignado_a);
  const filtradas = busqueda.trim()
    ? empresasFiltradas.filter(e=>e.nombre?.toLowerCase().includes(busqueda.toLowerCase()))
    : empresasFiltradas;
  const miasCount = userId ? empresas.filter(e => e.asignado_a === userId).length : empresas.length;
  return (
    <div>
      <div className="mb-5 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-black text-white tracking-tight">Pipeline</h1>
          <p className="text-zinc-500 text-sm mt-0.5">{filtradas.length} empresas · {filtradas.filter(e=>e.estatus==="caliente").length} calientes</p>
        </div>
        {userId && (
          <button onClick={() => setVerTodo(!verTodo)}
            className={"text-xs px-3 py-1.5 rounded-xl border font-medium transition-all mt-1 " + (verTodo ? "bg-zinc-700 border-zinc-600 text-gray-300" : "bg-teal-500/10 border-teal-500/30 text-teal-400")}>
            {verTodo ? `👁 Todo (${empresas.length})` : `👤 Mis empresas (${miasCount})`}
          </button>
        )}
      </div>
      <div className="mb-4">
        <input value={busqueda} onChange={e=>setBusqueda(e.target.value)}
          placeholder="Buscar empresa por nombre..."
          className="w-full bg-zinc-900 border border-zinc-800/60 rounded-xl px-4 py-2.5 text-white text-sm focus:outline-none focus:border-teal-500/50 transition-colors placeholder-zinc-600"/>
      </div>
      <div className="overflow-x-auto pb-4">
        <div className="flex gap-3" style={{minWidth:"max-content"}}>
          {ETAPAS.map(etapa=>{
            const items = filtradas.filter(e=>(e.etapa||"sin_contactar")===etapa.key);
            return (
              <div key={etapa.key} style={{width:"220px",flexShrink:0}}>
                <div className="flex items-center justify-between px-3 py-2.5 rounded-xl mb-3"
                  style={{background:etapa.bg,border:`1px solid ${etapa.border}`}}>
                  <span className="text-xs font-bold uppercase tracking-wider" style={{color:etapa.color}}>{etapa.label}</span>
                  <span className="text-xs px-2 py-0.5 rounded-full font-bold" style={{background:etapa.color+"22",color:etapa.color}}>{items.length}</span>
                </div>
                <div className="max-h-[65vh] overflow-y-auto pr-1 space-y-0">
                  {items.map(e=><KanbanCard key={e.id} empresa={e} onCambiarEtapa={cambiarEtapa} onAbrirModal={onAbrirModal}/>)}
                  {items.length===0&&<div className="text-center text-zinc-700 text-xs py-10 border border-dashed border-zinc-800/60 rounded-xl">Sin empresas</div>}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function PipelineViewWrapper({ empresas, setEmpresas, setEmpresasConSync, userId }) {
  const [modalPipeline, setModalPipeline] = useState(null);
  const guardarDesdePipeline = async (empresa) => {
    try {
      await apiFetch(`/api/empresas/${empresa.id}`, { method: "PUT", body: empresa });
      setEmpresasConSync(prev => prev.map(e => e.id===empresa.id ? {...e,...empresa} : e));
    } catch(e) { console.warn(e); }
    setModalPipeline(null);
  };
  return (
    <>
      <PipelineView empresas={empresas} setEmpresas={setEmpresas} onAbrirModal={e=>setModalPipeline(e)} userId={userId}/>
      {modalPipeline && (
        <ModalEmpresa empresa={modalPipeline} defaultTab="historial"
          onClose={()=>setModalPipeline(null)} onSave={guardarDesdePipeline}/>
      )}
    </>
  );
}

// ─────────────────────────────────────────────
// SESIÓN P: PANTALLA DE LOGIN
// ─────────────────────────────────────────────
function LoginScreen({ onLogin }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [cargando, setCargando] = useState(false);
  const [verPass, setVerPass] = useState(false);

  const intentarLogin = async () => {
    if (!email.trim() || !password.trim()) return;
    setCargando(true); setError("");
    try {
      const res = await fetch(`${BACKEND_URL}/api/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Credenciales incorrectas");
      setToken(data.token);
      onLogin({ email: data.email, user_id: data.user_id });
    } catch(e) {
      setError(e.message || "Credenciales incorrectas");
    }
    setCargando(false);
  };

  return (
    <div className="min-h-screen bg-zinc-950 flex items-center justify-center p-4" style={{fontFamily:"'DM Sans',system-ui,sans-serif"}}>
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <img src="data:image/jpeg;base64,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" alt="Xending" className="w-20 h-20 rounded-2xl object-contain mx-auto mb-4 bg-white p-1.5" />
          <h1 className="text-2xl font-black text-white tracking-tight">Ágata CRM</h1>
          <p className="text-zinc-500 text-sm mt-1">Xending Global Payments</p>
        </div>
        <div className="rounded-2xl border border-white/5 p-6 space-y-4" style={{background:"#1e2433"}}>
          <div>
            <label className="text-xs text-gray-300 block mb-1.5">Correo electrónico</label>
            <input
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              onKeyDown={e => e.key === "Enter" && intentarLogin()}
              placeholder="usuario@xendinglobal.com"
              autoFocus
              className="w-full border border-white/10 rounded-xl px-4 py-3 text-white text-sm focus:outline-none focus:border-teal-500 transition-colors placeholder-zinc-600" style={{background:"#1e2433"}}/>
          </div>
          <div>
            <label className="text-xs text-gray-300 block mb-1.5">Contraseña</label>
            <div className="relative">
              <input
                type={verPass ? "text" : "password"}
                value={password}
                onChange={e => setPassword(e.target.value)}
                onKeyDown={e => e.key === "Enter" && intentarLogin()}
                placeholder="••••••••••••"
                className="w-full border border-white/10 rounded-xl px-4 py-3 pr-12 text-white text-sm focus:outline-none focus:border-teal-500 transition-colors" style={{background:"#1e2433"}}/>
              <button type="button" onClick={() => setVerPass(!verPass)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-teal-400 transition-colors text-sm select-none">
                {verPass ? "🙈" : "👁"}
              </button>
            </div>
          </div>
          {error && (
            <div className="text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2">
              ⚠️ {error}
            </div>
          )}
          <button
            onClick={intentarLogin}
            disabled={cargando || !email.trim() || !password.trim()}
            className="w-full py-3 bg-teal-500 hover:bg-orange-500 disabled:opacity-40 text-black font-bold rounded-xl transition-all text-sm">
            {cargando ? "Verificando..." : "Entrar"}
          </button>
        </div>
        <p className="text-center text-zinc-700 text-xs mt-4">Acceso privado · Ágata v2.0</p>
      </div>
    </div>
  );
}

export default function App() {
  const [autenticado, setAutenticado] = useState(false);
  const [currentUser, setCurrentUser] = useState({ email: "", user_id: null });
  const [vista, setVista] = useState("dashboard");
  const [empresas, setEmpresas] = useState([]);
  const [dbCargado, setDbCargado] = useState(false);
  const [iaInput, setIaInput] = useState("");
  const [toast, setToast] = useState("");
  const [busquedaGlobal, setBusquedaGlobal] = useState("");
  const [busquedaAbierta, setBusquedaAbierta] = useState(false);
  const busquedaRef = useRef(null);
  const [immexData, setImmexData] = useState(() => {
    try { const s = localStorage.getItem("immex_data"); return s ? JSON.parse(s) : []; } catch { return []; }
  });
  const [immexMeta, setImmexMeta] = useState(() => {
    try { const s = localStorage.getItem("immex_meta"); return s ? JSON.parse(s) : null; } catch { return null; }
  });
  const [sugerenciasHistorial, setSugerenciasHistorial] = useState(() => {
    try { const s = localStorage.getItem("immex_sugerencias"); return s ? JSON.parse(s) : []; } catch { return []; }
  });

  // ── Listener sesión expirada ──
  useEffect(() => {
    const handler = () => { clearToken(); setAutenticado(false); setCurrentUser({ email: "", user_id: null }); };
    window.addEventListener("agata:session_expired", handler);
    return () => window.removeEventListener("agata:session_expired", handler);
  }, []);

  // ── Cargar empresas desde Supabase — solo cuando autenticado=true y hay token ──
  useEffect(() => {
    if (!autenticado) return; // esperar a que el login complete y el token esté en memoria
    async function cargarEmpresas() {
      try {
        const data = await apiFetch("/api/empresas");
        if (Array.isArray(data) && data.length > 0) {
          setEmpresas(data);
          setDbCargado(true);
        } else {
          // DB vacía — migrar desde localStorage si hay datos
          const local = localStorage.getItem("prospector_empresas");
          const localData = local ? JSON.parse(local) : SAMPLE;
          if (localData.length > 0) {
            try {
              await apiFetch("/api/empresas/bulk", { method: "POST", body: { empresas: localData } });
              showToast("✅ Datos migrados a la base de datos correctamente");
            } catch (e) {
              console.warn("No se pudo migrar:", e.message);
            }
          }
          setEmpresas(localData);
          setDbCargado(true);
        }
      } catch (e) {
        console.warn("Error cargando DB, usando localStorage:", e.message);
        const local = localStorage.getItem("prospector_empresas");
        setEmpresas(local ? JSON.parse(local) : SAMPLE);
        setDbCargado(true);
      }
    }
    cargarEmpresas();
  }, [autenticado]);

  // Recordatorio IMMEX: semana 2 de cada mes (días 8-15)
  useEffect(() => {
    const hoy = new Date();
    const dia = hoy.getDate();
    const key = `immex_remind_${hoy.getFullYear()}_${hoy.getMonth()}`;
    if (dia >= 8 && dia <= 15 && !localStorage.getItem(key)) {
      localStorage.setItem(key, "1");
      setTimeout(() => showToast("🏭 Semana 2 — ¡Descarga el Directorio IMMEX actualizado en snice.gob.mx!"), 2000);
    }
  }, []);

  // localStorage solo como respaldo para IMMEX (no para empresas)
  useEffect(() => {
    try { localStorage.setItem("immex_data", JSON.stringify(immexData)); } catch {}
  }, [immexData]);

  useEffect(() => {
    try { localStorage.setItem("immex_meta", JSON.stringify(immexMeta)); } catch {}
  }, [immexMeta]);

  useEffect(() => {
    try { localStorage.setItem("immex_sugerencias", JSON.stringify(sugerenciasHistorial)); } catch {}
  }, [sugerenciasHistorial]);

  const showToast = (msg) => { setToast(msg); setTimeout(()=>setToast(""),3000); };

  // ── Guardar empresa en Supabase ──
  const persistirEmpresa = async (empresa) => {
    try {
      await apiFetch("/api/empresas", { method: "POST", body: empresa });
    } catch (e) {
      console.warn("Error guardando en DB:", e.message);
      // Fallback: guardar en localStorage
      try { localStorage.setItem("prospector_empresas", JSON.stringify(empresas)); } catch {}
    }
  };

  // ── Actualizar empresa en Supabase ──
  const actualizarEmpresa = async (id, cambios) => {
    try {
      await apiFetch(`/api/empresas/${id}`, { method: "PUT", body: cambios });
    } catch (e) {
      console.warn("Error actualizando en DB:", e.message);
    }
  };

  // ── Eliminar empresa de Supabase ──
  const eliminarEmpresaDB = async (id) => {
    try {
      await apiFetch(`/api/empresas/${id}`, { method: "DELETE" });
    } catch (e) {
      console.warn("Error eliminando de DB:", e.message);
    }
  };

  const agregarDesdeIA = async (empresa) => {
    const existe = empresas.find(e => e.nombre.toLowerCase() === empresa.nombre.toLowerCase());
    if (existe) {
      showToast(`✏️ "${empresa.nombre}" actualizado en CRM`);
      setEmpresasConSync(p => p.map(e => e.nombre.toLowerCase() === empresa.nombre.toLowerCase() ? {...e,...empresa} : e));
    } else {
      try {
        const resultado = await apiFetch("/api/empresas", { method: "POST", body: empresa });
        const empresaConId = Array.isArray(resultado) ? resultado[0] : resultado;
        const empresaFinal = empresaConId?.id ? empresaConId : { ...empresa, id: Date.now() };
        showToast(`✅ "${empresa.nombre}" agregado al CRM`);
        setEmpresas(p => [...p, empresaFinal]);
      } catch (e) {
        console.warn("Error guardando empresa:", e.message);
        showToast(`✅ "${empresa.nombre}" agregado al CRM`);
        setEmpresas(p => [...p, { ...empresa, id: Date.now() }]);
      }
    }
  };

  const abrirIAconEmpresa = (nombre) => {
    setIaInput(nombre);
    setVista("ia");
  };

  const [empresaDesdeDB, setEmpresaDesdeDB] = useState(null);

  const abrirEmpresaDesdeDashboard = (empresa) => {
    setEmpresaDesdeDB(empresa);
    setVista("crm");
  };

  // ── Búsqueda global (Sesión K) ──
  const resultadosBusqueda = useMemo(() => {
    const q = busquedaGlobal.trim().toLowerCase();
    if (!q || q.length < 2) return [];
    return empresas.filter(e =>
      e.nombre?.toLowerCase().includes(q) ||
      e.contacto?.toLowerCase().includes(q) ||
      e.sector?.toLowerCase().includes(q) ||
      e.ciudad?.toLowerCase().includes(q) ||
      e.correo?.toLowerCase().includes(q) ||
      e.notas?.toLowerCase().includes(q)
    ).slice(0, 8);
  }, [busquedaGlobal, empresas]);

  const abrirDesdeBusqueda = (empresa) => {
    setEmpresaDesdeDB(empresa);
    setVista("crm");
    setBusquedaGlobal("");
    setBusquedaAbierta(false);
  };

  useEffect(() => {
    const handler = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "k") {
        e.preventDefault();
        setBusquedaAbierta(true);
        setTimeout(() => busquedaRef.current?.focus(), 50);
      }
      if (e.key === "Escape") { setBusquedaAbierta(false); setBusquedaGlobal(""); }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  // ── setEmpresas con sincronización a Supabase ──
  // Detecta qué empresas se agregaron/modificaron/eliminaron y sincroniza
  const setEmpresasConSync = useCallback((updater) => {
    setEmpresas(prev => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      // Detectar eliminadas
      const eliminadas = prev.filter(e => !next.find(n => n.id === e.id));
      eliminadas.forEach(e => apiFetch(`/api/empresas/${e.id}`, { method: "DELETE" }).catch(console.warn));
      // Detectar nuevas o modificadas
      next.forEach(e => {
        const original = prev.find(o => o.id === e.id);
        if (!original) {
          apiFetch("/api/empresas", { method: "POST", body: e }).catch(console.warn);
        } else if (JSON.stringify(original) !== JSON.stringify(e)) {
          apiFetch(`/api/empresas/${e.id}`, { method: "PUT", body: e }).catch(console.warn);
        }
      });
      return next;
    });
  }, []);

  if (!autenticado) return <LoginScreen onLogin={(u) => { setCurrentUser(u || { email: "", user_id: null }); setAutenticado(true); }} />;

  return (
    <div className="min-h-screen overflow-x-hidden" style={{background:"#13171f",fontFamily:"'DM Sans',system-ui,sans-serif"}}
      onClick={(e) => { if (busquedaAbierta && !e.target.closest('[data-busqueda]')) { setBusquedaAbierta(false); } }}>
      {/* Sidebar */}
      <div className="fixed left-0 top-0 h-full w-56 border-r border-white/5 z-20 flex flex-col hidden lg:flex" style={{background:"#1a1f2e"}}>
        <div className="px-5 py-5 border-b border-white/5">
          <div className="flex items-center gap-3">
            <img src="data:image/jpeg;base64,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" alt="Xending" className="w-9 h-9 rounded-full bg-white p-0.5" style={{objectFit:"cover",objectPosition:"left center",width:"36px",height:"36px"}} />
            <div>
              <div className="text-white font-bold text-sm leading-tight">Ágata CRM</div>
              <div className="text-zinc-500 text-xs mt-0.5">by Xending</div>
            </div>
          </div>
        </div>
        {/* Búsqueda global — Sesión K */}
        <div className="px-3 py-2 border-b border-zinc-800/60 relative" data-busqueda>
          <div className="relative">
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500 text-xs">🔍</span>
            <input
              ref={busquedaRef}
              value={busquedaGlobal}
              onChange={e => { setBusquedaGlobal(e.target.value); setBusquedaAbierta(true); }}
              onFocus={() => setBusquedaAbierta(true)}
              placeholder="Buscar... (Ctrl+K)"
              className="w-full bg-zinc-800/80 border border-zinc-700/60 rounded-xl pl-7 pr-3 py-1.5 text-white text-xs focus:outline-none focus:border-teal-500/60 placeholder-zinc-600 transition-colors"/>
            {busquedaGlobal && (
              <button onClick={()=>{setBusquedaGlobal("");setBusquedaAbierta(false);}} className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white text-xs">✕</button>
            )}
          </div>
          {busquedaAbierta && resultadosBusqueda.length > 0 && (
            <div className="absolute left-3 right-3 top-full mt-1 bg-zinc-900 border border-zinc-700/60 rounded-xl shadow-2xl z-50 overflow-hidden">
              {resultadosBusqueda.map(e => (
                <button key={e.id} onClick={() => abrirDesdeBusqueda(e)}
                  className="w-full text-left px-3 py-2 hover:bg-zinc-800 transition-colors border-b border-zinc-800/50 last:border-0">
                  <div className="text-white text-xs font-medium truncate">{e.nombre}</div>
                  <div className="text-zinc-500 text-xs truncate">{[e.sector, e.ciudad, e.contacto].filter(Boolean).join(" · ")}</div>
                </button>
              ))}
              <div className="px-3 py-1.5 text-zinc-600 text-xs border-t border-white/5">
                {resultadosBusqueda.length} resultado{resultadosBusqueda.length !== 1 ? "s" : ""}
              </div>
            </div>
          )}
          {busquedaAbierta && busquedaGlobal.trim().length >= 2 && resultadosBusqueda.length === 0 && (
            <div className="absolute left-3 right-3 top-full mt-1 bg-zinc-900 border border-zinc-700/60 rounded-xl shadow-2xl z-50 px-3 py-3 text-zinc-500 text-xs">
              Sin resultados para "{busquedaGlobal}"
            </div>
          )}
        </div>
        <nav className="p-3 flex-1 space-y-0.5">
          {NAV.map(n=>(
            <button key={n.id} onClick={()=>setVista(n.id)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all ${
                vista===n.id
                  ? "text-white border-l-2 border-orange-500 bg-white/5 pl-3"
                  : "text-gray-400 hover:text-white hover:bg-white/5 border-l-2 border-transparent"
              }`}>
              <span className="text-base">{n.icon}</span>
              {n.label}
              {n.id==="crm"&&<span className={`ml-auto text-xs px-1.5 py-0.5 rounded-md ${vista==="crm"?"bg-orange-500/20 text-orange-400 font-bold":"bg-zinc-800 text-gray-500"}`}>{empresas.length}</span>}
            </button>
          ))}
        </nav>
        <div className="px-5 py-4 border-t border-white/5">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-zinc-700 flex items-center justify-center text-xs font-bold text-gray-300">
              {currentUser.email ? currentUser.email.substring(0,2).toUpperCase() : "FA"}
            </div>
            <div>
              <div className="text-xs text-white font-semibold truncate max-w-[110px]">{currentUser.email || "Fernando Arroyo C."}</div>
              <div className="text-xs text-gray-300">Xending Global Payments</div>
            </div>
          </div>
        </div>
      </div>

      {/* Mobile nav */}
      <div className="lg:hidden fixed bottom-0 left-0 right-0 backdrop-blur-xl border-t border-white/5 z-20" style={{background:"#1a1f2e"}}>
        <div className="flex">
          {NAV.map(n=>(
            <button key={n.id} onClick={()=>setVista(n.id)}
              className={`flex-1 flex flex-col items-center gap-1 py-3 text-xs transition-all ${vista===n.id?"text-teal-400":"text-zinc-600 hover:text-gray-400"}`}>
              <span className={`text-lg transition-transform ${vista===n.id?"scale-110":""}`}>{n.icon}</span>
              <span className="font-medium">{n.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Main content */}
      <div className="lg:pl-56 pb-20 lg:pb-0">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 lg:py-10">
          {vista==="dashboard" && <Dashboard empresas={empresas} setVista={setVista} onAbrirEmpresa={abrirEmpresaDesdeDashboard} userId={currentUser.user_id}/>}
          {vista==="crm" && <CRMView empresas={empresas} setEmpresas={setEmpresasConSync} onAbrirIA={abrirIAconEmpresa} empresaInicial={empresaDesdeDB} onClearEmpresaInicial={()=>setEmpresaDesdeDB(null)}/>}
          {vista==="pipeline" && <PipelineViewWrapper empresas={empresas} setEmpresas={setEmpresas} setEmpresasConSync={setEmpresasConSync} userId={currentUser.user_id}/>}
          {vista==="calendario" && <CalendarioView empresas={empresas} userId={currentUser.user_id}/>}
          {vista==="ia" && <IAView onGuardarEnCRM={agregarDesdeIA} defaultInput={iaInput}/>}
          {vista==="reporte" && <ReporteView empresas={empresas}/>}
          {vista==="immex" && <IMMEXView immexData={immexData} setImmexData={setImmexData} immexMeta={immexMeta} setImmexMeta={setImmexMeta} empresas={empresas} onGuardarEnCRM={agregarDesdeIA} onAbrirIA={abrirIAconEmpresa} sugerenciasHistorial={sugerenciasHistorial} setSugerenciasHistorial={setSugerenciasHistorial}/>}
        </div>
      </div>

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-24 lg:bottom-8 left-1/2 -translate-x-1/2 bg-zinc-800/95 backdrop-blur-sm border border-zinc-700/60 rounded-2xl px-5 py-3 text-sm text-white shadow-2xl shadow-black/50 z-50 flex items-center gap-2"
          style={{animation:"fadeUp 0.25s ease"}}>
          {toast}
        </div>
      )}

      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;700;900&display=swap');
        @keyframes fadeUp{from{opacity:0;transform:translateY(10px) translateX(-50%)}to{opacity:1;transform:translateY(0) translateX(-50%)}}
        *{box-sizing:border-box}
        ::-webkit-scrollbar{width:4px;height:8px}
        ::-webkit-scrollbar-track{background:rgba(39,39,42,0.6);border-radius:99px}
        ::-webkit-scrollbar-thumb{background:#52525b;border-radius:99px}
        ::-webkit-scrollbar-thumb:hover{background:#a16207}
        input[type="checkbox"]{accent-color:#0891b2}
        select{cursor:pointer}
      `}</style>
    </div>
  );
}
