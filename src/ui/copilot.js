// copilot.js — the embedded analyst. It answers from live workspace data through tools, shows the
// evidence behind each answer, and can only change things through cards the user confirms.
import { html, useState, useEffect, useRef, useApp, OwnerSelect, titleCase, fmtDate } from './kit.js';
import { runTurn, saveLocalLlm, loadLocalLlm, testConnection } from '../ai/agent.js';
import { buildTools, overviewPayload, campaignsPayload, workspaceNotes } from '../ai/tools.js';
import { buildSystemPrompt, turnContext } from '../ai/prompt.js';

const SUGGESTIONS = [
  'Where do we stand against the targets?',
  'Which campaign should we stop, and what is the evidence?',
  'How much cash have we collected?',
  'What changed in the two weeks before the fest?',
  'Turn the three biggest risks into tasks with owners.',
];

// ---------- a small, safe markdown renderer (no innerHTML) ----------
function inline(text) {
  const out = []; const re = /(\*\*[^*]+\*\*|`[^`]+`)/g; let last = 0; let m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    out.push(tok.startsWith('**') ? html`<b>${tok.slice(2, -2)}</b>` : html`<code>${tok.slice(1, -1)}</code>`);
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
export function Markdown({ text }) {
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  const blocks = []; let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { rows.push(lines[i].trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())); i++; }
      const body = rows.filter((r) => !r.every((c) => /^:?-{2,}:?$/.test(c)));
      blocks.push(html`<table><thead><tr>${body[0].map((c) => html`<th>${inline(c)}</th>`)}</tr></thead><tbody>${body.slice(1).map((r) => html`<tr>${r.map((c) => html`<td>${inline(c)}</td>`)}</tr>`)}</tbody></table>`);
      continue;
    }
    if (/^\s*([-*•])\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*([-*•])\s+/.test(lines[i])) { items.push(lines[i].replace(/^\s*([-*•])\s+/, '')); i++; }
      blocks.push(html`<ul>${items.map((t) => html`<li>${inline(t)}</li>`)}</ul>`);
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) { items.push(lines[i].replace(/^\s*\d+[.)]\s+/, '')); i++; }
      blocks.push(html`<ol>${items.map((t) => html`<li>${inline(t)}</li>`)}</ol>`);
      continue;
    }
    if (/^#{1,4}\s+/.test(line)) { blocks.push(html`<p><b>${inline(line.replace(/^#{1,4}\s+/, ''))}</b></p>`); i++; continue; }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^\s*([-*•]|\d+[.)])\s+/.test(lines[i]) && !/^\s*\|.*\|\s*$/.test(lines[i]) && !/^#{1,4}\s+/.test(lines[i])) { para.push(lines[i]); i++; }
    blocks.push(html`<p>${para.map((t, j) => html`${j ? html`<br />` : ''}${inline(t)}`)}</p>`);
  }
  return html`<div class="text">${blocks}</div>`;
}

function preview(result) {
  try {
    if (result && Array.isArray(result.rows) && Array.isArray(result.columns)) {
      const head = result.columns.join(' | ');
      const body = result.rows.slice(0, 12).map((r) => r.map((v) => (v == null ? '' : v)).join(' | ')).join('\n');
      return `${head}\n${body}${result.row_count > 12 ? `\n… ${result.row_count} rows in all` : ''}`;
    }
    const s = JSON.stringify(result, null, 1);
    return s.length > 1400 ? `${s.slice(0, 1400)}\n… (${s.length} characters)` : s;
  } catch { return ''; }
}

function Evidence({ msg }) {
  const steps = msg.trace || [];
  return html`<details class="evidence">
    <summary>Evidence: ${steps.length ? `${steps.length} look-up${steps.length > 1 ? 's' : ''} on live data` : 'snapshot only'}, as of ${msg.as_of}</summary>
    <ol>
      <li>Snapshot sent with the question: headline metrics and campaign table as of ${msg.as_of}.</li>
      ${steps.map((s) => html`<li><b>${s.name}</b>: ${s.summary}${s.ok ? '' : html` <span class="chip bad">failed</span>`}
        ${s.sql && html`<pre>${s.sql}</pre>`}
        ${s.args_text && !s.sql && html`<pre>${s.args_text}</pre>`}
        ${s.preview && html`<details><summary class="faint">Result</summary><pre>${s.preview}</pre></details>`}</li>`)}
    </ol>
  </details>`;
}

function ProposalCard({ p, onUpdate }) {
  const { store, state, toast, go } = useApp();
  const [t, setT] = useState(p.task || null);
  if (p.type === 'decision') {
    const d = p.decision;
    const confirm = () => { store.setCampaignPlan(d.sponsor_campaign_id, { decision: d.decision, decision_note: d.note }, 'copilot, confirmed by you'); onUpdate({ ...p, status: 'confirmed' }); toast('Decision recorded'); };
    return html`<div class=${`proposal ${p.status === 'confirmed' ? 'done' : p.status === 'dismissed' ? 'dismissed' : ''}`} data-proposal=${p.proposal_id}>
      <div class="small muted">Proposed decision</div>
      <div class="title">${titleCase(d.decision)}: ${d.campaign_name}</div>
      <div class="small" style=${{ marginTop: '4px' }}>${d.note}</div>
      ${p.status === 'pending' ? html`<div class="actions"><button class="btn primary sm" onClick=${confirm}>Confirm and record</button><button class="btn sm" onClick=${() => onUpdate({ ...p, status: 'dismissed' })}>Dismiss</button></div>`
      : html`<div class="small" style=${{ marginTop: '6px' }}>${p.status === 'confirmed' ? html`Recorded on Campaigns. <button class="btn quiet sm" onClick=${() => go('campaigns')}>Open</button>` : 'Dismissed. Nothing was saved.'}</div>`}
    </div>`;
  }
  const confirm = () => { const made = store.addTask({ ...t, source: 'copilot' }, 'copilot, confirmed by you'); onUpdate({ ...p, task: t, status: 'confirmed', task_id: made.task_id }); toast('Task added to the board'); };
  return html`<div class=${`proposal ${p.status === 'confirmed' ? 'done' : p.status === 'dismissed' ? 'dismissed' : ''}`} data-proposal=${p.proposal_id}>
    <div class="small muted">Proposed task</div>
    ${p.status === 'pending' ? html`
      <input class="input" style=${{ width: '100%', fontWeight: 600, margin: '4px 0 6px' }} value=${t.title} aria-label="Task title" onInput=${(e) => setT({ ...t, title: e.target.value })} />
      <div class="row wrap">
        <${OwnerSelect} cls="select sm" value=${t.owner_id} onChange=${(v) => setT({ ...t, owner_id: v })} team=${state.ref.team} />
        <input class="input sm" type="date" value=${t.due_date || ''} aria-label="Due date" onInput=${(e) => setT({ ...t, due_date: e.target.value })} />
        <select class="select sm" value=${t.priority} aria-label="Priority" onChange=${(e) => setT({ ...t, priority: e.target.value })}><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select>
        ${t.linked_id && html`<span class="chip accent">${t.linked_type}: ${t.linked_id}</span>`}
      </div>
      ${t.rationale && html`<div class="small muted" style=${{ marginTop: '6px' }}>Why: ${t.rationale}</div>`}
      <div class="actions"><button class="btn primary sm" onClick=${confirm} disabled=${!t.title.trim()}>Confirm and add</button><button class="btn sm" onClick=${() => onUpdate({ ...p, status: 'dismissed' })}>Dismiss</button></div>`
    : html`<div class="title">${t.title}</div>
      <div class="small" style=${{ marginTop: '4px' }}>${p.status === 'confirmed' ? html`Added to the board for ${store.ownerName(t.owner_id) || 'nobody yet'}, due ${fmtDate(t.due_date)}. <button class="btn quiet sm" onClick=${() => go('work')}>Open board</button>` : 'Dismissed. Nothing was saved.'}</div>`}
  </div>`;
}

function Setup({ provider, refresh }) {
  const saved = loadLocalLlm() || {};
  const [f, setF] = useState({ provider: saved.provider || 'gemini', key: saved.key || '', model: saved.model || 'gemini-3.5-flash', baseUrl: saved.baseUrl || '' });
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    saveLocalLlm(f.key.trim() ? { ...f, key: f.key.trim() } : null);
    const p = await refresh();
    if (p && p.ready) { setBusy(true); const t = await testConnection(p); setBusy(false); setMsg(t); } else setMsg({ ok: false, message: 'No key saved.' });
  };
  return html`<div class="stack" style=${{ gap: '10px' }}>
    ${!provider.ready && html`<p class="note warn">${provider.reason || 'No model is connected.'} The rest of the app works without it.</p>`}
    <p class="small muted">On the deployed site the key sits on the server and nobody pastes anything. To use the copilot in this browser instead, paste a key here; it is stored only in this browser and sent only to the model provider.</p>
    <label class="field"><span>Provider</span><select class="select" value=${f.provider} onChange=${(e) => setF({ ...f, provider: e.target.value, model: e.target.value === 'gemini' ? 'gemini-3.5-flash' : f.model })}><option value="gemini">Google Gemini (free tier from Google AI Studio)</option><option value="openai">Any OpenAI-compatible API</option></select></label>
    <label class="field"><span>API key</span><input class="input" type="password" autocomplete="off" value=${f.key} onInput=${(e) => setF({ ...f, key: e.target.value })} placeholder="Paste the key" /></label>
    <label class="field"><span>Model</span><input class="input" value=${f.model} onInput=${(e) => setF({ ...f, model: e.target.value })} /></label>
    ${f.provider === 'openai' && html`<label class="field"><span>Base URL</span><input class="input" value=${f.baseUrl} placeholder="https://api.openai.com/v1" onInput=${(e) => setF({ ...f, baseUrl: e.target.value })} /></label>`}
    <div class="row"><button class="btn primary sm" onClick=${save} disabled=${busy}>${busy ? 'Testing' : 'Save and test'}</button>${saved.key && html`<button class="btn sm" onClick=${async () => { saveLocalLlm(null); setF({ ...f, key: '' }); await refresh(); setMsg({ ok: true, message: 'Key removed from this browser.' }); }}>Remove key</button>`}</div>
    ${msg && html`<p class=${`note ${msg.ok ? '' : 'warn'}`}>${msg.message}</p>`}
    <p class="small muted">A Gemini key is free at <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a>.</p>
  </div>`;
}

export function Copilot() {
  const { store, state, snap, asOf, provider, refreshProvider, pendingAsk, clearPendingAsk, closeCopilot } = useApp();
  const chat = state.app.chat || [];
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState([]);
  const [settings, setSettings] = useState(false);
  const abort = useRef(null);
  const end = useRef(null);
  const promptCache = useRef({ version: -1, text: '' });

  useEffect(() => { if (end.current) end.current.scrollIntoView({ block: 'end' }); }, [chat.length, live.length, busy]);
  useEffect(() => { if (pendingAsk && !busy) { const q = pendingAsk; clearPendingAsk(); if (provider.ready) send(q); else setInput(q); } }, [pendingAsk, busy, provider.ready]);

  const setChat = (next) => store.setChat(next);
  const updateProposal = (msgId, p) => setChat((store.state.app.chat || []).map((m) => (m.id === msgId ? { ...m, proposals: (m.proposals || []).map((x) => (x.proposal_id === p.proposal_id ? p : x)) } : m)));

  async function send(text) {
    const q = String(text || '').trim();
    if (!q || busy || !provider.ready) return;
    setInput(''); setBusy(true); setLive([]);
    const st = store.state;
    const before = [...(st.app.chat || [])];
    const userMsg = { id: `m${Date.now()}`, role: 'user', text: q };
    setChat([...before, userMsg]);
    const trace = []; const proposals = [];
    const tools = buildTools({ store, asOf: () => asOf, addProposal: (p) => proposals.push(p) });
    try {
      if (promptCache.current.version !== store.version) promptCache.current = { version: store.version, text: await buildSystemPrompt(store) };
      const history = before.slice(-8).filter((m) => m.text).map((m) => ({ role: m.role, text: m.role === 'assistant' && (m.proposals || []).length
        ? `${m.text}\n[Cards shown to the user: ${m.proposals.map((p) => `${p.type === 'task' ? `task "${p.task.title}"` : `decision ${p.decision.decision} ${p.decision.sponsor_campaign_id}`} = ${p.status === 'confirmed' ? 'CONFIRMED and saved' : p.status === 'dismissed' ? 'dismissed, not saved' : 'still waiting, not saved'}`).join('; ')}]` : m.text }));
      const context = turnContext(overviewPayload(st, asOf), campaignsPayload(st, asOf), workspaceNotes(store, asOf), snap.as_of_label);
      abort.current = new AbortController();
      const res = await runTurn({ provider, system: promptCache.current.text, history, userText: `${context}\n\nQUESTION: ${q}`, tools, signal: abort.current.signal,
        onEvent: (e) => {
          if (e.type !== 'tool') return;
          const item = { name: e.name, summary: e.summary, ok: e.ok, ms: e.ms, sql: e.args && e.args.sql ? e.args.sql : null, args_text: e.args && Object.keys(e.args).length ? JSON.stringify(e.args) : '', preview: preview(e.result) };
          trace.push(item); setLive([...trace]);
        } });
      const botMsg = { id: `m${Date.now()}b`, role: 'assistant', text: res.text || '', error: res.error || null, trace, proposals, as_of: snap.as_of_label, via: provider.label };
      setChat([...(store.state.app.chat || []), botMsg]);
    } catch (e) {
      setChat([...(store.state.app.chat || []), { id: `m${Date.now()}e`, role: 'assistant', text: '', error: String(e && e.message ? e.message : e), trace, proposals, as_of: snap.as_of_label }]);
    }
    setBusy(false); setLive([]);
  }

  return html`<aside class="copilot" aria-label="Copilot" data-testid="copilot">
    <header>
      <div class="spread"><h2>Copilot</h2><div class="row"><button class="btn quiet sm" onClick=${() => setSettings(!settings)} aria-expanded=${settings}>Model</button>${chat.length > 0 && html`<button class="btn quiet sm" onClick=${() => setChat([])}>Clear</button>`}<button class="btn quiet sm" onClick=${closeCopilot} aria-label="Close copilot">Close</button></div></div>
      <div class="small muted" data-testid="provider">${provider.checking ? 'Looking for a model connection' : provider.ready ? provider.label : 'Not connected'}. Answers use this workspace's data as of ${snap.as_of_label}.</div>
    </header>
    <div class="msgs">
      ${(settings || (!provider.ready && !provider.checking)) && html`<${Setup} provider=${provider} refresh=${refreshProvider} />`}
      ${chat.length === 0 && provider.ready && html`<div class="stack"><p class="muted small">Ask about performance, a campaign, a date, or what to do next. It reads the same tables as the screens, shows what it looked up, and asks before saving anything.</p>
        <div class="suggest">${SUGGESTIONS.map((s) => html`<button onClick=${() => send(s)}>${s}</button>`)}</div></div>`}
      ${chat.map((m) => (m.role === 'user' ? html`<div class="msg user">${m.text}</div>` : html`<div class="msg bot" data-testid="bot-msg">
        ${m.error ? html`<p class="note warn">${m.error}</p>` : html`<${Markdown} text=${m.text} />`}
        ${(m.proposals || []).map((p) => html`<${ProposalCard} key=${p.proposal_id} p=${p} onUpdate=${(np) => updateProposal(m.id, np)} />`)}
        ${!m.error && html`<${Evidence} msg=${m} />`}
      </div>`))}
      ${busy && html`<div class="thinking" data-testid="thinking"><span class="dotdot">Working on live data</span>${live.map((s) => html`<span>${s.ok ? 'Read' : 'Tried'}: ${s.summary}</span>`)}</div>`}
      <div ref=${end}></div>
    </div>
    <div class="composer">
      <textarea aria-label="Ask the copilot" placeholder=${provider.ready ? 'Ask about the data, or ask it to line up tasks' : 'Connect a model to ask questions'} value=${input} disabled=${!provider.ready}
        onInput=${(e) => setInput(e.target.value)} onKeyDown=${(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(input); } }}></textarea>
      <div class="spread" style=${{ marginTop: '6px' }}>
        <span class="small faint">Enter to send. It cannot save anything without your confirmation.</span>
        ${busy ? html`<button class="btn sm" onClick=${() => abort.current && abort.current.abort()}>Stop</button>` : html`<button class="btn primary sm" disabled=${!input.trim() || !provider.ready} onClick=${() => send(input)} data-testid="send">Send</button>`}
      </div>
    </div>
  </aside>`;
}
