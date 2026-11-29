// data.js — the records themselves: browse and edit any table, import or reset, check quality, run SQL.
import { html, useState, useMemo, useEffect, useApp, Modal, Field, Prov, Caret, num, titleCase } from './kit.js';
import { PRIMARY_KEYS, dataQuality } from '../engine.js';
import { SOURCE_TABLES } from '../store.js';
import { runSql, SQL_GUIDE } from '../sqlLayer.js';
import { readWorkbook, workbookBytes } from '../importer.js';
import { saveFile } from '../files.js';

const PAGE = 50;
const EXAMPLE_SQL = `-- Confirmed partnerships and reported value by originating campaign, as of the selected date
SELECT originating_campaign_name AS campaign,
       COUNT(*) AS opportunities,
       SUM(stage = 'partner_confirmed') AS confirmed,
       SUM(confirmed_value_inr) AS reported_value_inr
FROM opportunity_asof
GROUP BY 1
ORDER BY reported_value_inr DESC`;

function parseCell(original, text) {
  if (text === '') return null;
  if (typeof original === 'number') { const n = Number(text); return Number.isNaN(n) ? text : n; }
  if (typeof original === 'boolean') return text === 'true' || text === '1';
  if (original == null && /^-?\d+(\.\d+)?$/.test(text)) return Number(text);
  return text;
}

function Cell({ value, onCommit, readOnly }) {
  const [v, setV] = useState(value == null ? '' : String(value));
  useEffect(() => setV(value == null ? '' : String(value)), [value]);
  if (readOnly) return html`<span class="num">${value == null ? '' : String(value)}</span>`;
  return html`<input class="cell-edit" value=${v} onInput=${(e) => setV(e.target.value)} onBlur=${() => { if (v !== (value == null ? '' : String(value))) onCommit(parseCell(value, v)); }} onKeyDown=${(e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { setV(value == null ? '' : String(value)); e.target.blur(); } }} />`;
}

function AddRow({ table, columns, onClose }) {
  const { store, toast } = useApp();
  const key = PRIMARY_KEYS[table];
  const [f, setF] = useState({});
  const save = () => {
    const row = {}; for (const c of columns) { const t = f[c]; row[c] = t == null || t === '' ? null : (/^-?\d+(\.\d+)?$/.test(t) && !/_id$|_at$|name$/.test(c) ? Number(t) : t); }
    const made = store.insertRow(table, row);
    toast(`Row added to ${table}${made && made[key] ? `: ${made[key]}` : ''}`); onClose();
  };
  return html`<${Modal} wide title=${`Add a row to ${table.replace(/_/g, ' ')}`} sub=${`Leave ${key} blank to get the next ID. Timestamps look like 2025-03-06T10:00:00+05:30.`} onClose=${onClose}>
    <div class="form-grid">${columns.map((c) => html`<${Field} label=${c}><input class="input" value=${f[c] || ''} placeholder=${c === key ? 'auto' : ''} onInput=${(e) => setF({ ...f, [c]: e.target.value })} /><//>`)}</div>
    <div class="actions"><button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" onClick=${save}>Add row</button></div>
  <//>`;
}

function TableEditor() {
  const { store, state } = useApp();
  const [table, setTable] = useState('opportunity_history');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const [adding, setAdding] = useState(false);
  const [confirmDel, setConfirmDel] = useState(null);
  const key = PRIMARY_KEYS[table];
  const rows = state.tables[table] || [];
  const columns = useMemo(() => [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((c) => !c.startsWith('_')), [rows]);
  const filtered = useMemo(() => { if (!q) return rows; const s = q.toLowerCase(); return rows.filter((r) => columns.some((c) => String(r[c] ?? '').toLowerCase().includes(s))); }, [rows, q, columns]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const p = Math.min(page, pages - 1);
  const slice = filtered.slice(p * PAGE, p * PAGE + PAGE);
  return html`<section>
    <h2>Records</h2>
    <div class="row wrap" style=${{ marginBottom: '10px' }}>
      <select class="select" aria-label="Table" value=${table} onChange=${(e) => { setTable(e.target.value); setPage(0); setQ(''); }}>${SOURCE_TABLES.map((t) => html`<option value=${t}>${t.replace(/_/g, ' ')} (${(state.tables[t] || []).length})</option>`)}</select>
      <input class="input" placeholder="Filter rows" aria-label="Filter rows" value=${q} onInput=${(e) => { setQ(e.target.value); setPage(0); }} />
      <span class="small muted">${filtered.length} rows${q ? ' match' : ''}. Click a cell to edit; changes save when you leave the cell.</span>
      <button class="btn" style=${{ marginLeft: 'auto' }} onClick=${() => setAdding(true)}>Add row</button>
    </div>
    <div class="table-wrap" style=${{ maxHeight: '56vh' }} data-testid="data-table"><table class="t">
      <thead><tr>${columns.map((c) => html`<th>${c}${c === key ? ' (key)' : ''}</th>`)}<th></th></tr></thead>
      <tbody>${slice.map((r) => html`<tr data-row=${r[key]}>
        ${columns.map((c) => html`<td style=${{ minWidth: /summary|reason|objective|audience|note/.test(c) ? '280px' : /name$|_at$/.test(c) ? '190px' : '104px' }}><${Cell} value=${r[c]} readOnly=${c === key} onCommit=${(v) => store.updateRow(table, r[key], { [c]: v })} /></td>`)}
        <td class="right nowrap">${r._origin === 'app' && html`<span class="chip accent">added here</span>`} ${confirmDel === r[key] ? html`<button class="btn sm danger" onClick=${() => { store.deleteRow(table, r[key]); setConfirmDel(null); }}>Confirm delete</button>` : html`<button class="btn sm quiet" onClick=${() => setConfirmDel(r[key])}>Delete</button>`}</td>
      </tr>`)}</tbody>
    </table></div>
    <div class="row" style=${{ marginTop: '8px' }}>
      <button class="btn sm" disabled=${p === 0} onClick=${() => setPage(p - 1)}>Previous</button>
      <span class="small muted">Page ${p + 1} of ${pages}</span>
      <button class="btn sm" disabled=${p >= pages - 1} onClick=${() => setPage(p + 1)}>Next</button>
    </div>
    ${adding && html`<${AddRow} table=${table} columns=${columns} onClose=${() => setAdding(false)} />`}
  </section>`;
}

function SqlConsole() {
  const { store, state, asOf, snap } = useApp();
  const [sql, setSql] = useState(EXAMPLE_SQL);
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [guide, setGuide] = useState(false);
  const run = async () => { setBusy(true); const r = await runSql(state, store.version, sql.replace(/^\s*--.*$/gm, ''), asOf, 200); setRes(r); setBusy(false); };
  return html`<section>
    <h2>Query console</h2>
    <p class="lede">Read-only SQL over the same tables the copilot uses, so any figure it gives can be reproduced here. Tables ending in <code>_asof</code> follow the date on the ruler (${snap.as_of_label}).</p>
    <textarea class="textarea sqlbox" rows="8" spellcheck="false" aria-label="SQL query" value=${sql} onInput=${(e) => setSql(e.target.value)} onKeyDown=${(e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') run(); }}></textarea>
    <div class="row" style=${{ margin: '8px 0 10px' }}><button class="btn primary" onClick=${run} disabled=${busy} data-testid="run-sql">${busy ? 'Running' : 'Run query'}</button><button class="btn quiet" onClick=${() => setGuide(!guide)} aria-expanded=${guide}><${Caret} open=${guide} /> Tables and what a row means</button></div>
    ${guide && html`<div class="table-wrap" style=${{ maxHeight: '300px', marginBottom: '10px' }}><table class="t"><thead><tr><th>Table</th><th>One row is</th><th>Notes</th></tr></thead><tbody>${SQL_GUIDE.map((g) => html`<tr><td class="sqlbox">${g.table}</td><td class="small">${g.grain}</td><td class="small">${g.note}</td></tr>`)}</tbody></table></div>`}
    ${res && res.error && html`<p class="note warn" data-testid="sql-error">${res.error}</p>`}
    ${res && !res.error && html`<div><p class="small muted">${res.row_count} row${res.row_count === 1 ? '' : 's'}${res.truncated ? ', first 200 shown' : ''}, as of ${res.as_of}</p>
      <div class="table-wrap" style=${{ maxHeight: '44vh' }} data-testid="sql-result"><table class="t"><thead><tr>${res.columns.map((c) => html`<th>${c}</th>`)}</tr></thead><tbody>${res.rows.map((r) => html`<tr>${r.map((v) => html`<td class=${typeof v === 'number' ? 'right num' : ''}>${v == null ? '' : typeof v === 'number' ? num(v, Number.isInteger(v) ? 0 : 2) : String(v)}</td>`)}</tr>`)}</tbody></table></div></div>`}
  </section>`;
}

export function Data() {
  const { store, state, toast } = useApp();
  const [confirmReset, setConfirmReset] = useState(false);
  const [importMsg, setImportMsg] = useState(null);
  const [showGuide, setShowGuide] = useState(false);
  const dq = useMemo(() => dataQuality(state.tables, state.dq), [state]);
  const diff = useMemo(() => store.diffFromOriginal(), [store.version]);

  const onWorkbook = async (e) => {
    const file = e.target.files && e.target.files[0]; e.target.value = '';
    if (!file) return;
    try {
      const out = readWorkbook(new Uint8Array(await file.arrayBuffer()));
      if (out.missing.length > 5) { setImportMsg({ bad: true, text: `That workbook has none of the expected tabs. Missing: ${out.missing.join(', ')}.` }); return; }
      const merged = { ...state.tables, ...out.tables };
      const rep = store.replaceSourceTables(merged, file.name);
      const removed = Object.values(rep).reduce((a, r) => a + (r.duplicate_rows_removed || 0), 0);
      setImportMsg({ text: `Loaded ${file.name}: ${out.sheets_read.join(', ')}. ${removed} duplicate row${removed === 1 ? '' : 's'} removed.${out.missing.length ? ` Tabs not found, kept as they were: ${out.missing.join(', ')}.` : ''}` });
    } catch (err) { setImportMsg({ bad: true, text: `Could not read that file: ${err.message || err}` }); }
  };
  const onWorkspace = async (e) => {
    const file = e.target.files && e.target.files[0]; e.target.value = '';
    if (!file) return;
    try { store.importWorkspace(await file.text()); setImportMsg({ text: `Workspace restored from ${file.name}.` }); } catch (err) { setImportMsg({ bad: true, text: String(err.message || err) }); }
  };
  const save = async (name, data, type) => { const r = await saveFile(name, data, type); toast(r.message); };
  const exportXlsx = () => save('t-minus-tables.xlsx', workbookBytes(state), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');

  return html`<div class="page" data-page="data">
    <section>
      <h1>Data</h1>
      <p class="lede">Loaded from <b>${state.ref.source_file}</b>. Every screen and the copilot read these tables live, and changes are saved in this browser${store.canPersist ? '' : ' (storage is unavailable here, so changes last until the tab closes)'}.</p>
      <div class="row wrap">
        <label class="btn">Import a workbook (.xlsx)<input type="file" accept=".xlsx,.xls" class="hide" onChange=${onWorkbook} data-testid="import-xlsx" /></label>
        <button class="btn" onClick=${exportXlsx}>Export tables (.xlsx)</button>
        <button class="btn" onClick=${() => save('t-minus-workspace.json', store.exportWorkspace(), 'application/json')}>Export workspace (.json)</button>
        <label class="btn">Restore a workspace (.json)<input type="file" accept=".json" class="hide" onChange=${onWorkspace} /></label>
        <button class="btn danger" style=${{ marginLeft: 'auto' }} onClick=${() => setConfirmReset(true)} data-testid="reset">Reset to the original dataset</button>
      </div>
      ${importMsg && html`<p class=${`note ${importMsg.bad ? 'warn' : ''}`} style=${{ marginTop: '10px' }}>${importMsg.text}</p>`}
    </section>

    <section class="grid-2">
      <div>
        <h2>What was cleaned at load</h2>
        <div class="table-wrap"><table class="t" data-testid="dq-table"><thead><tr><th>Table</th><th class="right">Rows supplied</th><th class="right">Unique</th><th class="right">Retries removed</th><th>IDs</th></tr></thead>
          <tbody>${dq.tables.map((r) => html`<tr><td>${r.table.replace(/_/g, ' ')}</td><td class="right num">${r.raw_rows}</td><td class="right num">${r.unique_rows}</td><td class="right num">${r.duplicate_rows_removed || 0}</td><td class="small">${(r.duplicate_ids || []).join(', ')}${(r.conflicting_ids || []).length ? html` <span class="chip bad">conflicting: ${r.conflicting_ids.join(', ')}</span>` : ''}</td></tr>`)}</tbody></table></div>
        <p class="small muted" style=${{ marginTop: '6px' }}>A repeated ID with an identical row is an import retry and counts once. A repeated ID with different contents is flagged; the first row is kept.</p>
      </div>
      <div>
        <h2>Checks on the current data</h2>
        <div class="table-wrap"><table class="t"><thead><tr><th>Check</th><th class="right">Rows</th></tr></thead><tbody>${dq.checks.map((c) => html`<tr><td>${c.check}</td><td class="right num">${c.count ? html`<span class="chip warn">${c.count}</span>` : 0}</td></tr>`)}</tbody></table></div>
        <h2 style=${{ marginTop: '16px' }}>Differences from the original dataset</h2>
        ${diff.length ? html`<div class="table-wrap" data-testid="diff-table"><table class="t"><thead><tr><th>Table</th><th class="right">Added</th><th class="right">Removed</th><th class="right">Changed</th></tr></thead><tbody>${diff.map((x) => html`<tr><td>${x.table.replace(/_/g, ' ')}</td><td class="right num">${x.rows_added}</td><td class="right num">${x.rows_removed}</td><td class="right num">${x.rows_changed}</td></tr>`)}</tbody></table></div>` : html`<p class="note" data-testid="diff-none">None. The source tables match the original dataset row for row.</p>`}
      </div>
    </section>

    <${TableEditor} />
    <${SqlConsole} />

    <section>
      <button class="btn quiet" onClick=${() => setShowGuide(!showGuide)} aria-expanded=${showGuide}><${Caret} open=${showGuide} /> The dataset's own rules (Read me and field guide)</button>
      ${showGuide && html`<div class="stack" style=${{ marginTop: '8px' }}>
        <div class="panel pad"><ol style=${{ margin: 0, paddingLeft: '18px' }}>${(state.ref.readme || []).map((t) => html`<li style=${{ marginBottom: '6px' }}>${t}</li>`)}</ol></div>
        <div class="table-wrap" style=${{ maxHeight: '50vh' }}><table class="t"><thead><tr><th>Source table</th><th>Field</th><th>Type</th><th>Meaning</th></tr></thead><tbody>${(state.ref.field_guide || []).map((g) => html`<tr><td class="small">${g.source_table}</td><td class="sqlbox">${g.field}</td><td class="small">${g.data_type}</td><td class="small">${g.meaning}</td></tr>`)}</tbody></table></div>
      </div>`}
    </section>

    ${confirmReset && html`<${Modal} title="Reset to the original dataset?" sub="This discards every edit, task, ledger entry, plan input and chat in this browser and reloads the dataset as supplied. Export the workspace first if you want to keep it." onClose=${() => setConfirmReset(false)}>
      <div class="actions"><button class="btn" onClick=${() => setConfirmReset(false)}>Keep my workspace</button><button class="btn primary" data-testid="confirm-reset" onClick=${() => { store.resetToOriginal(); setConfirmReset(false); toast('Workspace reset to the original dataset'); }}>Reset workspace</button></div>
    <//>`}
  </div>`;
}
