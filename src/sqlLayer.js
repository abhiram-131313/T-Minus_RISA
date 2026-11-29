// sqlLayer.js — an in-memory SQLite copy of the workspace, rebuilt whenever the data changes.
// The "*_asof" tables are filled by the same engine functions the dashboard uses, so a query
// result and a number on screen cannot disagree. Read-only: SELECT / WITH statements only.

import initSqlJs from 'sql.js/dist/sql-asm.js';
import { snapshot, horizonMs, cutoffMs, ts, dataQuality, betStatuses, projection } from './engine.js';

let SQLPromise = null;
const cache = new Map(); // key: `${version}|${asOf}` -> db
const MAX_CACHE = 3;

function sqlite() {
  if (!SQLPromise) SQLPromise = initSqlJs();
  return SQLPromise;
}

const clean = (v) => {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
};

function createTable(db, name, rows, columns) {
  const cols = columns || [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((c) => !c.startsWith('_') || c === '_origin');
  if (!cols.length) return;
  const colName = (c) => (c === '_origin' ? 'row_origin' : c);
  db.run(`CREATE TABLE "${name}" (${cols.map((c) => `"${colName(c)}"`).join(', ')})`);
  if (!rows.length) return;
  const stmt = db.prepare(`INSERT INTO "${name}" VALUES (${cols.map(() => '?').join(', ')})`);
  for (const r of rows) stmt.run(cols.map((c) => (c === '_origin' ? (r._origin || 'source') : clean(r[c]))));
  stmt.free();
}

/** Table and column notes shown to people in the SQL console and to the copilot. */
export const SQL_GUIDE = [
  { table: 'brands', grain: 'one row per brand', note: 'Static. brand_id is the key; names are labels.' },
  { table: 'contacts', grain: 'one row per person at a brand', note: 'Static. A brand can have several contacts.' },
  { table: 'sponsor_campaigns', grain: 'one row per acquisition campaign', note: 'planned_start_at / planned_end_at are plans, not results. channel: email, linkedin, introduction, web_inbound.' },
  { table: 'sponsor_interactions', grain: 'one row per event (already de-duplicated)', note: 'FULL history, not filtered by date. event_type: outreach_sent, delivered, replied, meeting_booked, meeting_held, opt_out, introduction_received, web_inbound. Filter occurred_at yourself or use interactions_asof.' },
  { table: 'brand_qualification_history', grain: 'one row per status version (de-duplicated)', note: 'FULL history of full-state versions. Never count or sum these rows as brands: use brand_status_asof for current status.' },
  { table: 'opportunities', grain: 'one row per potential partnership', note: 'Static. support_type cash or in_kind. sponsor_campaign_id = originating campaign.' },
  { table: 'opportunity_history', grain: 'one row per stage version (de-duplicated)', note: 'FULL history of full-state versions. Never sum values across versions: use opportunity_asof for current stage and value.' },
  { table: 'sponsor_activations', grain: 'one row per sponsor-to-attendee-campaign link', note: 'Association only; no causal uplift can be read from it.' },
  { table: 'targets', grain: 'one row per target version', note: 'Use targets_asof for the version in force.' },
  { table: 'interactions_asof', grain: 'events at or before the as-of cutoff', note: 'Same columns as sponsor_interactions.' },
  { table: 'attempts_asof', grain: 'one row per outreach attempt (attempt_id)', note: 'seq_no = 1 for the first approach to a contact within a campaign, 2+ for follow-ups. replied / meeting_held / opted_out are 0 or 1. reply_outcome: positive, neutral, not_interested, wrong_contact.' },
  { table: 'brand_status_asof', grain: 'one row per brand', note: 'Latest qualification_status at the cutoff, plus touched / replied / positive_reply / meeting_held / opportunities / confirmed_partner flags and first_touch_campaign_id.' },
  { table: 'opportunity_asof', grain: 'one row per opportunity', note: 'Latest stage at the cutoff. confirmed_value_inr is non-zero only when stage = partner_confirmed. is_open 1/0, idle_days = days since the last stage change, ever_confirmed 1/0.' },
  { table: 'campaign_metrics_asof', grain: 'one row per campaign', note: 'Ready-made campaign metrics and rule_status (scale, scale_test, change, stop, insufficient).' },
  { table: 'funnel_asof', grain: 'one row per headline metric (metric, value)', note: 'The dashboard numbers.' },
  { table: 'targets_asof', grain: 'one row', note: 'Goals in force and actuals at the cutoff.' },
  { table: 'payments', grain: 'one row per ledger entry', note: 'APP DATA entered by the team, not in the source dataset. kind: invoice or receipt. This is the only record of cash.' },
  { table: 'tasks', grain: 'one row per task', note: 'APP DATA. status: todo, doing, blocked, done. source: manual, copilot, rule, starter.' },
  { table: 'campaign_plans', grain: 'one row per campaign', note: 'APP DATA. run_state, decision (scale/change/stop/hold), budget_planned_inr, spend_to_date_inr (blank unless the team entered them).' },
  { table: 'bets', grain: 'one row per strategy bet', note: 'APP DATA: the plan. confidence, effort and thresholds are the team\'s assumptions.' },
  { table: 'bet_status_asof', grain: 'one row per bet', note: 'KPI value, sample size and verdict at the cutoff.' },
  { table: 'team', grain: 'one row per team member', note: 'owner_id to owner_name.' },
  { table: 'attendee_campaign_summary', grain: 'one row per attendee campaign', note: 'DERIVED from the separate Attendee dataset, season totals only. marketing_spend_inr here is ATTENDEE campaign spend, not sponsor campaign spend. Joins to sponsor_activations.attendee_campaign_id; the link is an association and shows no uplift.' },
  { table: 'data_quality', grain: 'one row per source table', note: 'Raw rows, unique rows and duplicate IDs removed at load.' },
  { table: 'audit_log', grain: 'one row per change made in the app', note: 'APP DATA. Who changed what and when.' },
];

function build(SQL, state, asOf) {
  const db = new SQL.Database();
  const T = state.tables;
  const app = state.app;
  const snap = snapshot(T, app, asOf, { withRows: true });
  const horizon = horizonMs(T, asOf);
  const cutoff = cutoffMs(asOf);

  for (const name of ['event', 'targets', 'brands', 'contacts', 'sponsor_campaigns', 'sponsor_interactions', 'brand_qualification_history', 'opportunities', 'opportunity_history', 'sponsor_activations']) {
    createTable(db, name, T[name] || []);
  }
  createTable(db, 'team', state.ref.team || [], ['owner_id', 'owner_name']);
  createTable(db, 'attendee_campaign_summary', state.ref.attendee_campaign_summary || []);

  createTable(db, 'interactions_asof', (T.sponsor_interactions || []).filter((i) => { const t = ts(i.occurred_at); return t != null && t <= cutoff; }));
  createTable(db, 'attempts_asof', snap.rows.attempts, ['attempt_id', 'root_event', 'started_at', 'seq_no', 'brand_id', 'brand_name', 'contact_id', 'contact_name', 'sponsor_campaign_id', 'campaign_name', 'channel', 'owner_id', 'delivered', 'replied', 'reply_outcome', 'replied_at', 'meeting_booked', 'meeting_held', 'meeting_held_at', 'opted_out']);
  createTable(db, 'brand_status_asof', snap.rows.brands, ['brand_id', 'brand_name', 'industry', 'owner_id', 'owner_name', 'created_at', 'qualification_status', 'qualification_reason', 'qualification_source_campaign_id', 'qualification_source_campaign_name', 'status_since', 'days_in_status', 'first_touch_campaign_id', 'first_touch_at', 'attempts', 'touched', 'replied', 'positive_reply', 'meeting_held', 'opted_out_contacts', 'opportunities', 'has_open_opportunity', 'reached_proposal', 'confirmed_partner']);
  createTable(db, 'opportunity_asof', snap.rows.opportunities, ['opportunity_id', 'opportunity_name', 'brand_id', 'brand_name', 'primary_contact_id', 'primary_contact_name', 'sponsor_campaign_id', 'originating_campaign_name', 'support_type', 'created_at', 'stage', 'stage_since', 'proposed_value_inr', 'confirmed_value_inr', 'owner_id', 'owner_name', 'versions', 'max_stage_reached', 'reached_proposal', 'reached_negotiating', 'ever_confirmed', 'first_confirmed_at', 'is_open', 'idle_days', 'age_days']);
  createTable(db, 'campaign_metrics_asof', snap.campaigns.map(({ indicators, ...m }) => m));

  const funnelRows = [];
  const push = (group, obj) => { for (const [k, v] of Object.entries(obj)) if (v === null || ['number', 'string'].includes(typeof v)) funnelRows.push({ metric_group: group, metric: k, value: v }); };
  push('funnel', snap.funnel); push('counts', snap.counts); push('qualification', snap.qualification); push('opportunities_by_stage', snap.opportunities_by_stage);
  push('value', snap.value); push('cash_ledger', { received_inr: snap.cash.received_inr, invoiced_inr: snap.cash.invoiced_inr, outstanding_inr: snap.cash.outstanding_inr, receipts: snap.cash.receipts });
  push('diagnostics', { stalled_opportunities: snap.diagnostics.stalled_opportunities.length, stalled_value_inr: snap.diagnostics.stalled_value_inr, unworked_qualified_brands: snap.diagnostics.unworked_qualified_brands.length, contacts_never_touched: snap.diagnostics.contacts_never_touched, followup_attempts: snap.diagnostics.followup_attempts, followup_replies: snap.diagnostics.followup_replies });
  push('context', { as_of: snap.as_of_label, days_to_event: snap.days_to_event });
  createTable(db, 'funnel_asof', funnelRows, ['metric_group', 'metric', 'value']);
  createTable(db, 'targets_asof', snap.target ? [snap.target] : [], ['version', 'effective_at', 'qualified_brands_goal', 'qualified_brands_actual', 'qualified_gap', 'confirmed_partnerships_goal', 'confirmed_partnerships_actual', 'confirmed_gap']);

  createTable(db, 'payments', app.payments || [], ['payment_id', 'opportunity_id', 'brand_id', 'brand_name', 'kind', 'amount_inr', 'date', 'note', 'entered_at']);
  createTable(db, 'tasks', (app.tasks || []).map((t) => ({ ...t, owner_name: (state.ref.team.find((m) => m.owner_id === t.owner_id) || {}).owner_name || null })), ['task_id', 'title', 'description', 'owner_id', 'owner_name', 'due_date', 'status', 'priority', 'linked_type', 'linked_id', 'source', 'rationale', 'created_at', 'updated_at', 'completed_at']);
  createTable(db, 'campaign_plans', app.campaign_plans || [], ['sponsor_campaign_id', 'run_state', 'decision', 'decision_note', 'decided_at', 'budget_planned_inr', 'spend_to_date_inr']);
  createTable(db, 'bets', (app.bets || []).map((b) => ({ bet_id: b.bet_id, name: b.name, decision: b.decision, thesis: b.thesis, evidence: b.evidence, confidence: b.confidence, effort_person_weeks: b.effort_person_weeks, budget_inr: b.budget_inr, spend_inr: b.spend_inr, owner_id: b.owner_id, weeks: b.weeks, test: b.test, kpi_label: b.kpi && b.kpi.label, scale_at: b.kpi && b.kpi.scale_at, stop_below: b.kpi && b.kpi.stop_below, risk: b.risk })));
  createTable(db, 'bet_status_asof', betStatuses(app, snap, horizon), ['bet_id', 'name', 'decision', 'kpi_label', 'value', 'n', 'n_label', 'min_n', 'scale_at', 'stop_below', 'verdict', 'action', 'note']);
  const dq = dataQuality(T, state.dq);
  createTable(db, 'data_quality', dq.tables.map((r) => ({ ...r, table_name: r.table, duplicate_ids: (r.duplicate_ids || []).join(', '), conflicting_ids: (r.conflicting_ids || []).join(', ') })), ['table_name', 'raw_rows', 'unique_rows', 'duplicate_rows_removed', 'duplicate_ids', 'conflicting_ids']);
  createTable(db, 'audit_log', (app.audit || []).map((a) => ({ ...a, changed_at: a.at, table_name: a.table })), ['audit_id', 'changed_at', 'actor', 'action', 'table_name', 'row_id', 'summary']);

  // median(x): SQLite has no built-in median.
  if (typeof db.create_aggregate === 'function') {
    db.create_aggregate('median', {
      init: () => [],
      step: (acc, v) => { if (v !== null && v !== undefined && !Number.isNaN(Number(v))) acc.push(Number(v)); return acc; },
      finalize: (acc) => { if (!acc.length) return null; acc.sort((a, b) => a - b); const m = Math.floor(acc.length / 2); return acc.length % 2 ? acc[m] : (acc[m - 1] + acc[m]) / 2; },
    });
  }
  return { db, snap };
}

export async function getDb(state, version, asOf = 'latest') {
  const key = `${version}|${asOf || 'latest'}`;
  if (cache.has(key)) return cache.get(key);
  const SQL = await sqlite();
  const built = build(SQL, state, asOf || 'latest');
  cache.set(key, built);
  while (cache.size > MAX_CACHE) {
    const oldest = cache.keys().next().value;
    try { cache.get(oldest).db.close(); } catch { /* already closed */ }
    cache.delete(oldest);
  }
  return built;
}

const FORBIDDEN = /\b(insert|update|delete|drop|alter|create|attach|detach|pragma|replace|vacuum|reindex|begin|commit|rollback)\b/i;

export function checkReadOnly(sql) {
  const s = String(sql || '').trim().replace(/;+\s*$/, '');
  if (!s) return { ok: false, error: 'Empty query.' };
  if (s.includes(';')) return { ok: false, error: 'One statement at a time.' };
  if (!/^(select|with)\b/i.test(s)) return { ok: false, error: 'Only SELECT or WITH queries are allowed: this console is read-only.' };
  const stripped = s.replace(/'(?:[^']|'')*'/g, "''").replace(/"(?:[^"]|"")*"/g, '""');
  if (FORBIDDEN.test(stripped)) return { ok: false, error: 'Only read-only queries are allowed.' };
  return { ok: true, sql: s };
}

/** Run one read-only query. Returns { columns, rows, row_count, truncated } or { error }. */
export async function runSql(state, version, sql, asOf = 'latest', limit = 200) {
  const check = checkReadOnly(sql);
  if (!check.ok) return { error: check.error };
  try {
    const { db, snap } = await getDb(state, version, asOf);
    const res = db.exec(check.sql);
    if (!res.length) return { columns: [], rows: [], row_count: 0, truncated: false, as_of: snap.as_of_label };
    const { columns, values } = res[res.length - 1];
    return { columns, rows: values.slice(0, limit), row_count: values.length, truncated: values.length > limit, as_of: snap.as_of_label };
  } catch (e) {
    return { error: String(e && e.message ? e.message : e) };
  }
}

export async function describeTables(state, version, asOf = 'latest', table = null) {
  const { db } = await getDb(state, version, asOf);
  const names = db.exec("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")[0].values.map((r) => r[0]);
  const guide = new Map(SQL_GUIDE.map((g) => [g.table, g]));
  const fieldGuide = state.ref.field_guide || [];
  const csvOf = { brands: 'brands.csv', contacts: 'contacts.csv', sponsor_campaigns: 'sponsor_campaigns.csv', sponsor_interactions: 'sponsor_interactions.csv', interactions_asof: 'sponsor_interactions.csv', brand_qualification_history: 'brand_qualification_history.csv', opportunities: 'opportunities.csv', opportunity_history: 'opportunity_history.csv', sponsor_activations: 'sponsor_activations.csv', targets: 'targets.csv', event: 'event.csv' };
  const describe = (name) => {
    const cols = db.exec(`PRAGMA table_info("${name}")`)[0]?.values.map((r) => r[1]) || [];
    const count = db.exec(`SELECT COUNT(*) FROM "${name}"`)[0].values[0][0];
    const g = guide.get(name) || {};
    const out = { table: name, rows: count, grain: g.grain || null, note: g.note || null, columns: cols };
    if (table) {
      out.column_details = cols.map((c) => {
        const fg = fieldGuide.find((f) => f.source_table === csvOf[name] && f.field === c);
        const distinct = db.exec(`SELECT COUNT(DISTINCT "${c}") FROM "${name}"`)[0].values[0][0];
        const d = { column: c, distinct_values: distinct };
        if (fg) { d.type = fg.data_type; d.meaning = fg.meaning; }
        if (distinct > 0 && distinct <= 12) d.values = db.exec(`SELECT "${c}", COUNT(*) FROM "${name}" GROUP BY 1 ORDER BY 2 DESC`)[0].values.map((r) => `${r[0]} (${r[1]})`);
        return d;
      });
    }
    return out;
  };
  if (table) {
    if (!names.includes(table)) return { error: `No table named ${table}. Tables: ${names.join(', ')}` };
    return describe(table);
  }
  return { tables: names.map(describe) };
}

export function clearSqlCache() {
  for (const { db } of cache.values()) { try { db.close(); } catch { /* ignore */ } }
  cache.clear();
}
