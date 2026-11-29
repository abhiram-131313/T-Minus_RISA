// A local stand-in for the Gemini and OpenAI-compatible APIs, used only by the end-to-end tests.
// It follows the documented wire formats, including Gemini's rule that a functionCall part's
// thoughtSignature must be sent back unchanged, so the test fails if the app drops it.
import { createServer } from 'node:http';

const port = Number(process.argv[2] || 3399);
const log = [];
const json = (res, status, obj) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
const read = async (req) => { const c = []; for await (const x of req) c.push(x); return JSON.parse(Buffer.concat(c).toString('utf8') || '{}'); };
const lastUserText = (contents) => { for (let i = contents.length - 1; i >= 0; i--) { const t = (contents[i].parts || []).find((p) => typeof p.text === 'string'); if (contents[i].role === 'user' && t) return t.text; } return ''; };

function geminiReply(model, body) {
  const contents = body.contents || [];
  const last = contents[contents.length - 1] || {};
  const question = lastUserText(contents).split('QUESTION:').pop().trim().toLowerCase();
  const toolResults = (last.parts || []).filter((p) => p.functionResponse);
  const fc = (name, args, sig) => ({ functionCall: { name, args }, thoughtSignature: sig });
  const text = (t) => ({ candidates: [{ content: { role: 'model', parts: [{ text: t }] }, finishReason: 'STOP' }], modelVersion: model });
  const call = (parts) => ({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }], modelVersion: model });

  if (toolResults.length) {
    // Validate what the docs require: the model turn that asked for the tools comes back verbatim.
    const prev = contents[contents.length - 2] || {};
    const calls = (prev.parts || []).filter((p) => p.functionCall);
    if (prev.role !== 'model' || !calls.length) return { error: 400, message: 'functionResponse without the preceding model functionCall turn' };
    if (!calls[0].thoughtSignature) return { error: 400, message: 'Function call is missing a thought_signature in functionCall parts.' };
    if (calls.length !== toolResults.length) return { error: 400, message: 'Number of function responses does not match function calls.' };
    const steps = contents.filter((c) => c.role === 'model' && (c.parts || []).some((p) => p.functionCall)).length;
    const r0 = toolResults[0].functionResponse.response.result;
    if (question.includes('two steps') && steps === 1) return call([fc('get_campaigns', {}, 'sig-step-2')]);
    if (question.includes('cash')) return text(`Cash collected is unknown as of ${r0.as_of}: the ledger query returned ${r0.rows[0][0]} receipts.\nEvidence: run_sql on payments.\nLimits: the source dataset has no bank receipts.`);
    if (question.includes('task')) return text(`I have proposed one task; it is waiting for your confirmation. ${r0.stalled_opportunities.count} opportunities are stalled.`);
    if (question.includes('two steps')) return text(`Two look-ups done. Confirmed partnerships: ${r0.campaigns.reduce((a, c) => a + c.confirmed_partnerships, 0)}.`);
    return text(`Done. ${JSON.stringify(r0).slice(0, 80)}`);
  }
  if (question.includes('cash')) return call([fc('run_sql', { sql: "SELECT COUNT(*) AS receipts, COALESCE(SUM(amount_inr), 0) AS received FROM payments WHERE kind = 'receipt'", purpose: 'Receipts in the ledger' }, 'sig-cash-1')]);
  if (question.includes('task')) return call([fc('get_pipeline_issues', {}, 'sig-task-1'), { functionCall: { name: 'propose_task', args: { title: 'Call Evergreen Living about the stalled negotiation', owner: 'Nisha Rao', due_date: '2026-12-05', priority: 'high', linked_type: 'opportunity', linked_id: 'O053', rationale: 'Negotiating since 6 Feb with no stage change.' } } }]);
  if (question.includes('two steps')) return call([fc('get_overview', { as_of: '2025-03-15' }, 'sig-step-1')]);
  if (question.includes('say ready')) return text('ready');
  const snapshotSeen = lastUserText(contents).includes('"confirmed_partnerships_now":');
  return text(`From the snapshot: ${snapshotSeen ? 'data received' : 'no data'}.`);
}

function openaiReply(body) {
  const msgs = body.messages || [];
  const last = msgs[msgs.length - 1] || {};
  if (last.role === 'tool') return { choices: [{ message: { role: 'assistant', content: `OpenAI-style answer after tool: ${String(last.content).slice(0, 60)}` } }] };
  const q = String(last.content || '').split('QUESTION:').pop().toLowerCase();
  if (q.includes('campaign')) return { choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'get_campaigns', arguments: '{}' } }] } }] };
  return { choices: [{ message: { role: 'assistant', content: 'ready' } }] };
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/__log') return json(res, 200, log);
  const g = url.pathname.match(/^\/v1beta\/models\/([^:]+):generateContent$/);
  if (g && req.method === 'POST') {
    const model = decodeURIComponent(g[1]);
    if (req.headers['x-goog-api-key'] !== 'test-key') return json(res, 403, { error: { code: 403, message: 'API key not valid.', status: 'PERMISSION_DENIED' } });
    const body = await read(req);
    log.push({ api: 'gemini', model, turns: (body.contents || []).length, hasSystem: Boolean(body.systemInstruction), tools: ((body.tools || [])[0]?.functionDeclarations || []).length });
    if (model === 'gemini-3.5-flash' && process.env.MOCK_FIRST_MODEL_DOWN) return json(res, 404, { error: { code: 404, message: `models/${model} is not found`, status: 'NOT_FOUND' } });
    const r = geminiReply(model, body);
    if (r.error) return json(res, r.error, { error: { code: r.error, message: r.message, status: 'INVALID_ARGUMENT' } });
    return json(res, 200, r);
  }
  if (url.pathname.endsWith('/chat/completions') && req.method === 'POST') {
    if (req.headers.authorization !== 'Bearer test-key') return json(res, 401, { error: { message: 'bad key' } });
    const body = await read(req);
    log.push({ api: 'openai', model: body.model, messages: (body.messages || []).length, tools: (body.tools || []).length });
    return json(res, 200, openaiReply(body));
  }
  json(res, 404, { error: { message: 'not found' } });
}).listen(port, () => console.log(`mock model APIs on ${port}`));
