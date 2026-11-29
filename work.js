// work.js — Execute: tasks with owners and deadlines, team load, and the log of every change.
import { html, useState, useMemo, useApp, Modal, Field, OwnerSelect, fmtDate, fmtShort, titleCase, today, num } from './kit.js';
import { addDays } from '../engine.js';

const COLS = [['todo', 'To do'], ['doing', 'Doing'], ['blocked', 'Blocked'], ['done', 'Done']];
const PRIORITY_RANK = { high: 0, medium: 1, low: 2 };
const SOURCE_WORD = { manual: 'Added by hand', copilot: 'From the copilot', rule: 'From a rule', starter: 'Starter task' };

function TaskForm({ task, onClose }) {
  const { store, state, toast } = useApp();
  const [f, setF] = useState(task ? { ...task } : { title: '', description: '', owner_id: null, due_date: addDays(today(), 3), priority: 'medium', status: 'todo', linked_type: '', linked_id: '', rationale: '' });
  const set = (k) => (e) => setF({ ...f, [k]: e && e.target ? e.target.value : e });
  const linkOptions = { campaign: (state.tables.sponsor_campaigns || []).map((c) => [c.sponsor_campaign_id, c.campaign_name]), bet: (state.app.bets || []).map((b) => [b.bet_id, b.name]), opportunity: (state.tables.opportunities || []).map((o) => [o.opportunity_id, `${o.brand_name} (${o.opportunity_id})`]), brand: (state.tables.brands || []).map((b) => [b.brand_id, b.brand_name]) };
  const save = () => {
    const data = { title: f.title.trim(), description: f.description, owner_id: f.owner_id || null, due_date: f.due_date || null, priority: f.priority, status: f.status, linked_type: f.linked_type || null, linked_id: f.linked_type ? f.linked_id || null : null, rationale: f.rationale };
    if (task) store.updateTask(task.task_id, data); else store.addTask(data);
    toast(task ? 'Task saved' : 'Task added'); onClose();
  };
  return html`<${Modal} title=${task ? 'Edit task' : 'New task'} onClose=${onClose}>
    <div class="stack">
      <${Field} label="What needs doing"><input class="input" value=${f.title} onInput=${set('title')} placeholder="Start with a verb and name the thing" /><//>
      <div class="form-grid">
        <${Field} label="Owner"><${OwnerSelect} value=${f.owner_id} onChange=${set('owner_id')} team=${state.ref.team} /><//>
        <${Field} label="Due"><input class="input" type="date" value=${f.due_date || ''} onInput=${set('due_date')} /><//>
        <${Field} label="Priority"><select class="select" value=${f.priority} onChange=${set('priority')}><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select><//>
        <${Field} label="Status"><select class="select" value=${f.status} onChange=${set('status')}>${COLS.map(([k, l]) => html`<option value=${k}>${l}</option>`)}</select><//>
        <${Field} label="Linked to"><select class="select" value=${f.linked_type || ''} onChange=${(e) => setF({ ...f, linked_type: e.target.value, linked_id: '' })}><option value="">Nothing</option><option value="campaign">A campaign</option><option value="bet">A bet</option><option value="opportunity">An opportunity</option><option value="brand">A brand</option></select><//>
        ${f.linked_type && html`<${Field} label=${titleCase(f.linked_type)}><select class="select" value=${f.linked_id || ''} onChange=${set('linked_id')}><option value="">Choose</option>${(linkOptions[f.linked_type] || []).map(([id, name]) => html`<option value=${id}>${name}</option>`)}</select><//>`}
      </div>
      <${Field} label="Why (the number behind it)"><input class="input" value=${f.rationale || ''} onInput=${set('rationale')} /><//>
      <${Field} label="Notes"><textarea class="textarea" rows="2" value=${f.description || ''} onInput=${set('description')}></textarea><//>
    </div>
    <div class="actions">
      ${task && html`<button class="btn danger" style=${{ marginRight: 'auto' }} onClick=${() => { store.deleteTask(task.task_id); toast('Task deleted'); onClose(); }}>Delete task</button>`}
      <button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" onClick=${save} disabled=${!f.title.trim()}>${task ? 'Save task' : 'Add task'}</button>
    </div>
  <//>`;
}

export function Work() {
  const { store, state, snap, go } = useApp();
  const [modal, setModal] = useState(null);
  const [owner, setOwner] = useState('');
  const [showAll, setShowAll] = useState(false);
  const tasks = state.app.tasks || [];
  const now = today();
  const name = (id) => (state.ref.team.find((t) => t.owner_id === id) || {}).owner_name || 'Unassigned';
  const linkName = (t) => {
    if (!t.linked_type || !t.linked_id) return null;
    if (t.linked_type === 'campaign') return (state.tables.sponsor_campaigns.find((c) => c.sponsor_campaign_id === t.linked_id) || {}).campaign_name || t.linked_id;
    if (t.linked_type === 'bet') return `Bet: ${(state.app.bets.find((b) => b.bet_id === t.linked_id) || {}).name || t.linked_id}`;
    if (t.linked_type === 'opportunity') return (state.tables.opportunities.find((o) => o.opportunity_id === t.linked_id) || {}).brand_name || t.linked_id;
    if (t.linked_type === 'brand') return (state.tables.brands.find((b) => b.brand_id === t.linked_id) || {}).brand_name || t.linked_id;
    return t.linked_id;
  };
  const shown = tasks.filter((t) => !owner || (owner === 'none' ? !t.owner_id : t.owner_id === owner));
  const open = tasks.filter((t) => t.status !== 'done');
  const overdue = open.filter((t) => t.due_date && t.due_date < now);
  const load = useMemo(() => state.ref.team.map((m) => ({ ...m, tasks: open.filter((t) => t.owner_id === m.owner_id).length, overdue: overdue.filter((t) => t.owner_id === m.owner_id).length, opps: snap.rows.opportunities.filter((o) => o.is_open && o.owner_id === m.owner_id).length, brands: snap.rows.brands.filter((b) => b.owner_id === m.owner_id).length })), [state, snap]);
  const audit = state.app.audit || [];

  return html`<div class="page" data-page="work">
    <section>
      <div class="spread"><h1>Work</h1><button class="btn primary" onClick=${() => setModal({})}>New task</button></div>
      <p class="lede">${open.length} open, ${overdue.length} overdue, ${tasks.length - open.length} done. Tasks come from three places: the team, the rules on Overview, and copilot suggestions the team confirmed. Due dates run on today's calendar.</p>
      <div class="row wrap" style=${{ marginBottom: '10px' }}>
        <select class="select sm" aria-label="Filter by owner" value=${owner} onChange=${(e) => setOwner(e.target.value)}><option value="">Everyone</option>${state.ref.team.map((t) => html`<option value=${t.owner_id}>${t.owner_name}</option>`)}<option value="none">Unassigned</option></select>
      </div>
      <div class="board" data-testid="board">
        ${COLS.map(([k, label]) => { const list = shown.filter((t) => t.status === k).sort((a, b) => (PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]) || String(a.due_date || '9').localeCompare(String(b.due_date || '9'))); return html`<div class="col" data-col=${k}>
          <h3><span>${label}</span><span class="faint num">${list.length}</span></h3>
          ${list.map((t) => { const late = t.status !== 'done' && t.due_date && t.due_date < now; const link = linkName(t); return html`<div class="card" data-task=${t.task_id}>
            <div class="title">${t.title}</div>
            <div class="meta">
              <span>${name(t.owner_id)}</span>
              ${t.due_date && html`<span class=${`chip ${late ? 'bad' : ''}`}>${late ? 'Overdue: ' : 'Due '}${fmtShort(t.due_date)}</span>`}
              <span class=${`chip ${t.priority === 'high' ? 'warn' : ''}`}>${titleCase(t.priority)}</span>
              ${link && html`<span class="chip accent">${link}</span>`}
              <span class="faint">${SOURCE_WORD[t.source] || ''}</span>
            </div>
            ${t.rationale && html`<div class="small muted" style=${{ marginTop: '6px' }}>${t.rationale}</div>`}
            <div class="controls">
              <select class="select sm" aria-label=${`Status of ${t.title}`} value=${t.status} onChange=${(e) => store.updateTask(t.task_id, { status: e.target.value })}>${COLS.map(([s, l]) => html`<option value=${s}>${l}</option>`)}</select>
              <button class="btn sm" onClick=${() => setModal({ task: t })}>Edit</button>
            </div>
          </div>`; })}
          ${list.length === 0 && html`<div class="faint small" style=${{ padding: '6px' }}>Nothing here.</div>`}
        </div>`; })}
      </div>
    </section>

    <section class="grid-2">
      <div>
        <h2>Team load</h2>
        <div class="table-wrap"><table class="t"><thead><tr><th>Person</th><th class="right">Open tasks</th><th class="right">Overdue</th><th class="right">Open deals owned</th><th class="right">Brands owned</th></tr></thead>
          <tbody>${load.map((m) => html`<tr><td>${m.owner_name} <span class="faint small">${m.owner_id}</span></td><td class="right num">${m.tasks}</td><td class="right num">${m.overdue ? html`<span class="chip bad">${m.overdue}</span>` : 0}</td><td class="right num">${m.opps}</td><td class="right num">${m.brands}</td></tr>`)}</tbody></table></div>
      </div>
      <div>
        <div class="spread"><h2>Change log</h2>${audit.length > 12 && html`<button class="btn quiet sm" onClick=${() => setShowAll(!showAll)}>${showAll ? 'Show fewer' : `Show all ${audit.length}`}</button>`}</div>
        <div class="table-wrap" style=${{ maxHeight: '360px' }} data-testid="audit"><table class="t"><thead><tr><th>When</th><th>Who</th><th>What changed</th></tr></thead>
          <tbody>${audit.length ? audit.slice(0, showAll ? 400 : 12).map((a) => html`<tr><td class="small nowrap">${fmtShort(a.at)} ${String(a.at).slice(11, 16)}</td><td class="small nowrap">${a.actor}</td><td class="small">${a.summary}</td></tr>`) : html`<tr><td colspan="3" class="muted">No changes yet. Every edit, task and confirmed copilot action is recorded here.</td></tr>`}</tbody></table></div>
      </div>
    </section>
    ${modal && html`<${TaskForm} task=${modal.task} onClose=${() => setModal(null)} />`}
  </div>`;
}
