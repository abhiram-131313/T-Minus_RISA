// api/llm.js — the only server code. It keeps the model key off the page: the browser sends a
// request body, this function adds the key and forwards it to one fixed provider.
//
// Environment variables (set them in Vercel, or in a local .env file):
//   GEMINI_API_KEY        required for the default setup (free at https://aistudio.google.com/apikey)
//   LLM_MODEL             optional, default gemini-3.5-flash
//   LLM_FALLBACK_MODELS   optional, comma separated, tried when the first model is unavailable
//   LLM_PROVIDER          optional: "gemini" (default) or "openai" for any OpenAI-compatible API
//   LLM_API_KEY, LLM_BASE_URL   used when LLM_PROVIDER=openai (for example Groq or OpenRouter)

// GEMINI_BASE_URL exists only so the automated tests can point at a local stand-in for the Gemini API.
const GEMINI_BASE = () => (process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/models').replace(/\/$/, '');
const MAX_BODY_BYTES = 600_000;
const hits = new Map(); // light per-instance throttle: 40 requests a minute per caller

function config() {
  const provider = (process.env.LLM_PROVIDER || 'gemini').toLowerCase() === 'openai' ? 'openai' : 'gemini';
  const key = provider === 'gemini' ? (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || process.env.LLM_API_KEY || '') : (process.env.LLM_API_KEY || '');
  const first = process.env.LLM_MODEL || (provider === 'gemini' ? 'gemini-3.5-flash' : 'gpt-4o-mini');
  const fallbacks = (process.env.LLM_FALLBACK_MODELS ?? (provider === 'gemini' ? 'gemini-2.5-flash,gemini-3.1-flash-lite' : '')).split(',').map((s) => s.trim()).filter(Boolean);
  const models = [first, ...fallbacks.filter((m) => m !== first)];
  const baseUrl = (process.env.LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
  return { provider, key, models, baseUrl };
}

function throttled(req) {
  const who = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'anon').split(',')[0].trim();
  const now = Date.now();
  const list = (hits.get(who) || []).filter((t) => now - t < 60_000);
  list.push(now); hits.set(who, list);
  if (hits.size > 2000) hits.clear();
  return list.length > 40;
}

async function readBody(req) {
  if (Buffer.isBuffer(req.body)) return JSON.parse(req.body.toString('utf8') || '{}');
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  if (req.readableEnded || req.complete) return {}; // the host already consumed the stream: do not wait on it
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > MAX_BODY_BYTES) throw new Error('Request too large.'); chunks.push(c); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

function send(res, status, obj) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(obj));
}

export default async function handler(req, res) {
  const cfg = config();
  if (req.method === 'GET') return send(res, 200, { configured: Boolean(cfg.key), provider: cfg.provider, model: cfg.models[0] });
  if (req.method !== 'POST') return send(res, 405, { error: { message: 'Use GET or POST.' } });
  if (!cfg.key) return send(res, 503, { error: { message: 'No model key on the server. Set GEMINI_API_KEY and redeploy.' } });
  if (throttled(req)) return send(res, 429, { error: { message: 'Too many requests from this address. Wait a minute.' } });

  let payload;
  try { payload = await readBody(req); } catch (e) { return send(res, 400, { error: { message: `Bad request body: ${e.message}` } }); }
  const body = payload && payload.body;
  if (!body || typeof body !== 'object') return send(res, 400, { error: { message: 'Missing body.' } });
  if (JSON.stringify(body).length > MAX_BODY_BYTES) return send(res, 413, { error: { message: 'Request too large.' } });

  // A model already chosen for this turn must be one we allow; otherwise start from the first.
  const pinned = cfg.models.includes(payload.model) ? payload.model : null;
  const order = pinned ? [pinned] : cfg.models;
  let last = { status: 502, message: 'No model answered.' };

  // Time limits: the host stops a function at 60 s and shows its own error page, so every attempt
  // is cut off earlier and answered with a message the app can show.
  const started = Date.now();
  const BUDGET_MS = Number(process.env.LLM_BUDGET_MS || 52_000);
  const ATTEMPT_MS = Number(process.env.LLM_ATTEMPT_MS || (pinned ? 48_000 : 24_000));
  // Less model "thinking" per step: the app does the arithmetic with tools, so long reasoning only adds delay.
  const thinking = String(process.env.LLM_THINKING || 'low').toLowerCase();
  const withThinking = (b) => (cfg.provider !== 'gemini' || thinking === 'off' || (b.generationConfig && b.generationConfig.thinkingConfig))
    ? b : { ...b, generationConfig: { ...(b.generationConfig || {}), thinkingConfig: { thinkingLevel: thinking } } };

  const call = async (model, payloadBody, ms) => {
    const signal = AbortSignal.timeout(ms);
    const upstream = cfg.provider === 'gemini'
      ? await fetch(`${GEMINI_BASE()}/${encodeURIComponent(model)}:generateContent`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': cfg.key }, body: JSON.stringify(payloadBody), signal })
      : await fetch(`${cfg.baseUrl}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.key}` }, body: JSON.stringify({ ...payloadBody, model }), signal });
    const text = await upstream.text();
    let message = text.slice(0, 400);
    if (!upstream.ok) { try { const j = JSON.parse(text); message = (j.error && (j.error.message || j.error.status)) || message; } catch { /* keep the raw text */ } }
    return { ok: upstream.ok, status: upstream.status, text, message };
  };

  for (const model of order) {
    const left = BUDGET_MS - (Date.now() - started);
    if (left < 3000) break;
    const ms = Math.min(ATTEMPT_MS, left);
    try {
      let r = await call(model, withThinking(body), ms);
      // A model that does not accept the thinking setting gets the request again without it.
      if (!r.ok && r.status === 400 && /thinking/i.test(r.message)) {
        const left2 = BUDGET_MS - (Date.now() - started);
        if (left2 > 3000) r = await call(model, body, Math.min(ATTEMPT_MS, left2));
      }
      if (r.ok) {
        let data; try { data = JSON.parse(r.text); } catch { data = null; }
        if (data) return send(res, 200, { model, data });
        last = { status: 502, message: 'The model returned something that was not JSON.' };
        continue;
      }
      last = { status: r.status, message: r.message };
      // Try the next model only for "this model is unavailable" answers, never mid-turn.
      if (pinned || ![404, 429, 500, 503].includes(r.status)) break;
    } catch (e) {
      const timedOut = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
      last = timedOut
        ? { status: 504, message: `The model (${model}) took longer than ${Math.round(ms / 1000)} seconds to answer. Ask again; if it keeps happening, set LLM_MODEL to a faster model.` }
        : { status: 502, message: `Could not reach the model provider: ${e.message}` };
      if (pinned) break;
    }
  }
  return send(res, last.status, { error: { message: last.message, status: last.status } });
}
