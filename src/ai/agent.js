// agent.js — runs one copilot turn: model call, tool calls against live data, repeat, final answer.
// Three ways to reach a model, tried in this order:
//   1. Claude, when the app runs as a Claude artifact (the platform runs the tool loop).
//   2. The app's own /api/llm proxy, which holds the key on the server (Gemini by default).
//   3. A key pasted into Settings on this browser, calling the provider directly.

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const KEY_STORE = 'tminus.llm.v1';
const MAX_STEPS = 8;

export function loadLocalLlm() {
  try { return JSON.parse(globalThis.localStorage.getItem(KEY_STORE) || 'null'); } catch { return null; }
}
export function saveLocalLlm(cfg) {
  try { if (cfg) globalThis.localStorage.setItem(KEY_STORE, JSON.stringify(cfg)); else globalThis.localStorage.removeItem(KEY_STORE); } catch { /* storage blocked */ }
}

/** Find out which model connection is available. */
export async function detectProvider() {
  if (globalThis.__TMINUS_MOCK_LLM__) return { kind: 'mock', label: 'Scripted test model', ready: true };
  try {
    if (globalThis.claude && typeof globalThis.claude.use === 'function') {
      const sample = await Promise.race([globalThis.claude.use('sample'), new Promise((r) => setTimeout(() => r(null), 6000))]);
      if (sample) return { kind: 'claude-artifact', label: 'Claude (runs inside this page)', ready: true, sample };
    }
  } catch { /* not in an artifact */ }
  if (/^https?:$/.test(globalThis.location?.protocol || '')) {
    try {
      const r = await fetch('/api/llm', { method: 'GET' });
      if (r.ok) {
        const j = await r.json();
        if (j && j.configured) return { kind: 'proxy', provider: j.provider || 'gemini', model: j.model, label: `${j.model} via this app's server`, ready: true };
        if (j && j.configured === false) return withLocal({ kind: 'none', ready: false, reason: 'The server is running but has no model key (set GEMINI_API_KEY and redeploy).' });
      }
    } catch { /* no server route: static hosting or file */ }
  }
  return withLocal({ kind: 'none', ready: false, reason: 'No model is connected yet.' });
}

function withLocal(fallback) {
  const local = loadLocalLlm();
  if (local && local.key) return { kind: 'direct', provider: local.provider || 'gemini', model: local.model || 'gemini-3.5-flash', key: local.key, baseUrl: local.baseUrl, label: `${local.model || 'gemini-3.5-flash'} with the key saved in this browser`, ready: true };
  return fallback;
}

class LlmError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

async function postJson(url, headers, body, signal) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  if (!r.ok) {
    const msg = (json && (json.error?.message || json.error?.status || json.message)) || text.slice(0, 300) || `HTTP ${r.status}`;
    throw new LlmError(msg, r.status);
  }
  return json;
}

function friendly(e) {
  if (e && (e.name === 'AbortError' || e.code === 'cancelled')) return 'Stopped.';
  if (e && e.code) { // errors from Claude inside an artifact carry a code
    const byCode = {
      not_granted: 'Claude was not allowed for this page, so the copilot is off in this view. Reload and allow it, or use the deployed site.',
      rate_limited: e.reason === 'usage_limit' ? 'Your Claude usage limit was reached. Try again later.' : 'Too many requests at once. Wait a moment and ask again.',
      refused: 'Claude declined this request. Rephrase it and try again.',
      session_expired: 'Sign in to Claude again, then retry.',
      prompt_too_large: 'The conversation has grown too long. Clear the chat and ask again.',
      empty_completion: 'The model returned no answer. Ask a narrower question.',
    };
    if (byCode[e.code]) return byCode[e.code];
    if (['sampling_disabled', 'not_declared', 'capability_disabled', 'capability_removed'].includes(e.code)) return 'Claude is not available in this view. Use the deployed site, or paste a model key under Model.';
    return `The model could not answer (${e.code}). ${e.message || ''}`.trim();
  }
  const s = e && e.status;
  if (s === 429) return 'The model\'s free quota is used up for the moment. Wait a minute and ask again.';
  if (s === 401 || s === 403) return 'The model key was rejected. Check the key under Model, or on the server.';
  if (s === 404) return 'The configured model name was not found. Set a current model name (for example gemini-3.5-flash).';
  if (s === 503 || s === 500) return 'The model service is busy. Try again in a few seconds.';
  return `The model could not be reached: ${e && e.message ? e.message : e}`;
}

// ---------- Gemini (native generateContent) ----------

function geminiTools(tools) {
  return [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })) }];
}

async function geminiTurn({ provider, system, history, userText, tools, onEvent, signal }) {
  const contents = [];
  for (const m of history) contents.push({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.text }] });
  contents.push({ role: 'user', parts: [{ text: userText }] });
  let pinnedModel = provider.kind === 'direct' ? provider.model : null;
  let emptyRetries = 0;

  for (let step = 0; step < MAX_STEPS; step++) {
    const body = { systemInstruction: { parts: [{ text: system }] }, contents, tools: geminiTools(tools), toolConfig: { functionCallingConfig: { mode: 'AUTO' } }, generationConfig: { temperature: 0.2, maxOutputTokens: 4096 } };
    let data;
    if (provider.kind === 'proxy') {
      const res = await postJson('/api/llm', {}, { body, model: pinnedModel }, signal);
      data = res.data; pinnedModel = res.model || pinnedModel; // stay on one model within a turn: thought signatures are model-specific
    } else {
      data = await postJson(`${GEMINI_URL}/${encodeURIComponent(pinnedModel)}:generateContent`, { 'x-goog-api-key': provider.key }, body, signal);
    }
    const cand = data && data.candidates && data.candidates[0];
    const content = cand && cand.content;
    const parts = (content && content.parts) || [];
    const calls = parts.filter((p) => p.functionCall);
    if (!calls.length) {
      const text = parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('').trim();
      if (text) return text;
      if (emptyRetries++ < 1) { contents.push({ role: 'user', parts: [{ text: 'Your last reply was empty. Answer the question now, using the data you already have.' }] }); continue; }
      throw new LlmError(`The model returned no answer (${cand && cand.finishReason ? cand.finishReason : 'empty response'}).`);
    }
    contents.push(content); // exactly as received, so thought signatures are passed back
    const responses = [];
    for (const p of calls) {
      const out = await runTool(tools, p.functionCall.name, p.functionCall.args || {}, onEvent);
      const fr = { name: p.functionCall.name, response: { result: out } };
      if (p.functionCall.id) fr.id = p.functionCall.id;
      responses.push({ functionResponse: fr });
    }
    contents.push({ role: 'user', parts: responses });
  }
  throw new LlmError('The question needed more steps than allowed. Try a narrower question.');
}

// ---------- OpenAI-compatible chat completions (Groq, OpenRouter, OpenAI, and others) ----------

async function openaiTurn({ provider, system, history, userText, tools, onEvent, signal }) {
  const messages = [{ role: 'system', content: system }];
  for (const m of history) messages.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.text });
  messages.push({ role: 'user', content: userText });
  const toolSpec = tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
  for (let step = 0; step < MAX_STEPS; step++) {
    const body = { messages, tools: toolSpec, tool_choice: 'auto', temperature: 0.2 };
    let data;
    if (provider.kind === 'proxy') data = (await postJson('/api/llm', {}, { body }, signal)).data;
    else data = await postJson(`${String(provider.baseUrl || 'https://api.openai.com/v1').replace(/\/$/, '')}/chat/completions`, { authorization: `Bearer ${provider.key}` }, { ...body, model: provider.model }, signal);
    const msg = data && data.choices && data.choices[0] && data.choices[0].message;
    if (!msg) throw new LlmError('The model returned no message.');
    if (!msg.tool_calls || !msg.tool_calls.length) {
      const text = typeof msg.content === 'string' ? msg.content.trim() : '';
      if (text) return text;
      throw new LlmError('The model returned an empty answer.');
    }
    messages.push(msg);
    for (const tc of msg.tool_calls) {
      let args = {}; try { args = JSON.parse(tc.function.arguments || '{}'); } catch { args = {}; }
      const out = await runTool(tools, tc.function.name, args, onEvent);
      messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(out) });
    }
  }
  throw new LlmError('The question needed more steps than allowed. Try a narrower question.');
}

// ---------- Claude inside an artifact: the platform drives the tool loop ----------

// There is no system role here: standing instructions travel as a leading user turn, and the
// turn list must start and end on a user turn. Tool results must be small plain data.
const TOOL_PRIORITY = ['run_sql', 'get_campaigns', 'get_pipeline_issues', 'propose_task', 'compare_dates', 'run_plan', 'get_projection', 'describe_data', 'get_overview', 'propose_campaign_decision'];

function capResult(out) {
  try {
    if (JSON.stringify(out).length <= 30000) return out;
    if (out && Array.isArray(out.rows)) return { ...out, rows: out.rows.slice(0, 15), truncated: `Result was large: showing 15 of ${out.row_count} rows. Aggregate or add LIMIT.` };
    return { note: 'Result too large to return in full.', preview: JSON.stringify(out).slice(0, 12000) };
  } catch { return { error: 'Result could not be serialised.' }; }
}

async function claudeArtifactTurn({ provider, system, history, userText, tools, onEvent, signal }) {
  const sample = provider.sample;
  let usable = tools;
  try {
    const limits = await sample.limits();
    if (!limits || !limits.tools) usable = [];
    else if (limits.tools.maxCount && tools.length > limits.tools.maxCount) usable = TOOL_PRIORITY.map((n) => tools.find((t) => t.name === n)).filter(Boolean).slice(0, limits.tools.maxCount);
  } catch { /* limits unknown: offer every tool and let the call decide */ }
  const rules = usable.length ? system : `${system}\n\nNOTE: look-up tools are unavailable in this viewer. Answer only from the SNAPSHOT, and say plainly when a question needs a look-up you cannot run here.`;
  const messages = [{ role: 'user', content: rules }];
  for (const m of history) if (m.text) messages.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.text });
  messages.push({ role: 'user', content: userText });
  const options = { signal, cache: false, onText: ({ text }) => onEvent({ type: 'text', text }) };
  if (usable.length) options.tools = usable.map((t) => ({ name: t.name, description: t.description.slice(0, 1000), inputSchema: t.parameters, execute: async (input) => capResult(await runTool(tools, t.name, input || {}, onEvent)) }));
  const res = await sample(messages, options);
  const text = (res && res.text ? res.text : '').trim();
  if (!text) throw new LlmError('The model returned an empty answer.');
  return text;
}

// ---------- scripted model for automated tests only ----------

async function mockTurn({ userText, tools, onEvent }) {
  const script = globalThis.__TMINUS_MOCK_LLM__;
  const question = userText.split('QUESTION:').pop().trim();
  const plan = typeof script === 'function' ? script(question) : { calls: [], answer: 'ok' };
  const results = [];
  for (const c of plan.calls || []) results.push(await runTool(tools, c.name, c.args || {}, onEvent));
  return typeof plan.answer === 'function' ? plan.answer(results) : plan.answer;
}

async function runTool(tools, name, args, onEvent) {
  const tool = tools.find((t) => t.name === name);
  const started = Date.now();
  let out;
  if (!tool) out = { error: `Unknown tool ${name}.` };
  else {
    try { out = await tool.execute(args || {}); } catch (e) { out = { error: String(e && e.message ? e.message : e) }; }
  }
  let summary = name;
  try { if (tool && tool.summarize) summary = tool.summarize(args || {}, out || {}); } catch { /* keep the tool name */ }
  onEvent({ type: 'tool', name, args, summary, ok: !(out && out.error), ms: Date.now() - started, result: out });
  return out;
}

/** Run one turn. history: [{role:'user'|'assistant', text}]. Returns { text } or { error }. */
export async function runTurn({ provider, system, history, userText, tools, onEvent = () => {}, signal }) {
  const args = { provider, system, history, userText, tools, onEvent, signal };
  try {
    let text;
    if (provider.kind === 'mock') text = await mockTurn(args);
    else if (provider.kind === 'claude-artifact') text = await claudeArtifactTurn(args);
    else if ((provider.provider || 'gemini') === 'gemini') text = await geminiTurn(args);
    else text = await openaiTurn(args);
    return { text };
  } catch (e) {
    return { error: friendly(e) };
  }
}

export async function testConnection(provider) {
  const res = await runTurn({ provider, system: 'Reply with the single word: ready', history: [], userText: 'Say ready.', tools: [{ name: 'noop', description: 'Does nothing. Do not call it.', parameters: { type: 'object', properties: {} }, execute: async () => ({}) }] });
  return res.error ? { ok: false, message: res.error } : { ok: true, message: `Connected. The model replied: "${res.text.slice(0, 40)}"` };
}
