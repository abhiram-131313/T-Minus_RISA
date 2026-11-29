// engine.js — the single place where numbers are computed.
// Pure functions: no DOM, no storage. The dashboard, the SQL layer and the AI tools all call these,
// so a figure on screen and a figure in a chatbot answer come from the same code.
//
// Rules implemented exactly as the workbook's "Read me" and "Field guide" state them:
//   1. Rows repeating a stable interaction/history ID are import retries: count once.
//   2. A selected date means the END of that day in Asia/Kolkata.
//   3. History tables hold full-state versions: use the latest version at or before the cutoff,
//      never sum states.
//   4. Interactions count only when occurred_at is at or before the cutoff.
//   5. Reported partnership value is not cash. Cash comes only from the app's own ledger.

export const STAGES = ['prospecting', 'contacted', 'proposal_sent', 'negotiating', 'partner_confirmed'];
export const OPEN_STAGES = ['prospecting', 'contacted', 'proposal_sent', 'negotiating'];
export const CLOSED_STAGES = ['lost', 'withdrawn'];
export const ROOT_EVENTS = ['outreach_sent', 'introduction_received', 'web_inbound'];
export const QUAL_STATUSES = ['unreviewed', 'engaged', 'qualified', 'unqualified', 'dormant'];
export const DAY = 86400000;
const IST_OFFSET_MIN = 330;

export const PRIMARY_KEYS = {
  event: 'event_name',
  targets: 'effective_at',
  brands: 'brand_id',
  contacts: 'contact_id',
  sponsor_campaigns: 'sponsor_campaign_id',
  sponsor_interactions: 'interaction_id',
  brand_qualification_history: 'history_id',
  opportunities: 'opportunity_id',
  opportunity_history: 'history_id',
  sponsor_activations: 'activation_id',
};

// ---------- time helpers ----------

const tsCache = new Map();
/** Parse an ISO timestamp (the data uses +05:30). Returns epoch ms or null. */
export function ts(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return value;
  let v = tsCache.get(value);
  if (v === undefined) {
    let s = String(value).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) s += 'T00:00:00+05:30';
    else if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)) s = s.replace(' ', 'T') + '+05:30';
    const p = Date.parse(s);
    v = Number.isNaN(p) ? null : p;
    if (tsCache.size > 20000) tsCache.clear();
    tsCache.set(value, v);
  }
  return v;
}

/** End of the given IST calendar day as epoch ms. 'latest'/null means no cutoff. */
export function cutoffMs(asOf) {
  if (!asOf || asOf === 'latest') return Infinity;
  const p = Date.parse(`${asOf}T23:59:59.999+05:30`);
  return Number.isNaN(p) ? Infinity : p;
}

/** IST calendar date (YYYY-MM-DD) for an epoch ms. */
export function istDate(ms) {
  if (ms == null || !Number.isFinite(ms)) return null;
  return new Date(ms + IST_OFFSET_MIN * 60000).toISOString().slice(0, 10);
}

/** ISO 8601 string in IST (+05:30) for an epoch ms. */
export function istIso(ms) {
  return new Date(ms + IST_OFFSET_MIN * 60000).toISOString().slice(0, 19) + '+05:30';
}

export function addDays(dateStr, n) {
  return istDate(ts(dateStr) + n * DAY);
}

export function daysBetween(aMs, bMs) {
  if (aMs == null || bMs == null) return null;
  return (bMs - aMs) / DAY;
}

// ---------- de-duplication ----------

function payloadKey(row) {
  const keys = Object.keys(row).filter((k) => !k.startsWith('_')).sort();
  return JSON.stringify(keys.map((k) => [k, row[k] ?? null]));
}

/**
 * Remove import retries: rows that repeat the same stable ID.
 * Identical copies are dropped silently; a repeated ID with a different payload is a conflict:
 * the first row is kept and the ID is reported.
 */
export function dedupe(rows, key) {
  const seen = new Map();
  const out = [];
  const duplicateIds = [];
  const conflicts = [];
  const missingId = [];
  for (const row of rows || []) {
    const id = row[key];
    if (id == null || id === '') { missingId.push(row); out.push(row); continue; }
    if (!seen.has(id)) { seen.set(id, payloadKey(row)); out.push(row); continue; }
    duplicateIds.push(id);
    if (seen.get(id) !== payloadKey(row) && !conflicts.includes(id)) conflicts.push(id);
  }
  return {
    rows: out,
    report: {
      raw_rows: (rows || []).length,
      unique_rows: out.length,
      duplicate_rows_removed: duplicateIds.length,
      duplicate_ids: [...new Set(duplicateIds)],
      conflicting_ids: conflicts,
      rows_missing_id: missingId.length,
    },
  };
}

/** De-duplicate every table that has a primary key. Returns { tables, dq }. */
export function cleanTables(rawTables) {
  const tables = {};
  const dq = {};
  for (const [name, rows] of Object.entries(rawTables || {})) {
    const key = PRIMARY_KEYS[name];
    if (!key) { tables[name] = rows || []; continue; }
    const { rows: clean, report } = dedupe(rows, key);
    tables[name] = clean;
    dq[name] = report;
  }
  for (const name of Object.keys(PRIMARY_KEYS)) if (!tables[name]) { tables[name] = []; }
  return { tables, dq };
}

// ---------- as-of helpers ----------

/** Latest full-state version per entity at or before the cutoff. Ties on time: higher history_id wins. */
export function latestVersions(rows, entityKey, cutoff, tsKey = 'effective_at', idKey = 'history_id') {
  const best = new Map();
  for (const row of rows || []) {
    const t = ts(row[tsKey]);
    if (t == null || t > cutoff) continue;
    const cur = best.get(row[entityKey]);
    if (!cur || t > cur._t || (t === cur._t && String(row[idKey]) > String(cur.row[idKey]))) {
      best.set(row[entityKey], { _t: t, row });
    }
  }
  const out = new Map();
  for (const [k, v] of best) out.set(k, v.row);
  return out;
}

/** The moment "now" means for idle-time maths: the cutoff, or for 'latest' the newest record in the data. */
export function horizonMs(tables, asOf) {
  const c = cutoffMs(asOf);
  if (Number.isFinite(c)) return c;
  let max = 0;
  const scan = (rows, key) => { for (const r of rows || []) { const t = ts(r[key]); if (t != null && t > max) max = t; } };
  scan(tables.sponsor_interactions, 'occurred_at');
  scan(tables.brand_qualification_history, 'effective_at');
  scan(tables.opportunity_history, 'effective_at');
  scan(tables.opportunities, 'created_at');
  const ev = (tables.event || [])[0];
  if (ev && ev.history_end) { const e = cutoffMs(ev.history_end); if (Number.isFinite(e) && e > max) max = e; }
  return max || Date.now();
}

export function eventInfo(tables) {
  const ev = (tables.event || [])[0] || {};
  return {
    name: ev.event_name || 'Festival',
    history_start: ev.history_start || null,
    history_end: ev.history_end || null,
    starts_ms: ts(ev.event_starts_at),
    ends_ms: ts(ev.event_ends_at),
    starts_at: ev.event_starts_at || null,
    currency: ev.currency || 'INR',
  };
}

const rate = (num, den) => (den > 0 ? num / den : null);
const sum = (arr, f) => arr.reduce((a, x) => a + (Number(f(x)) || 0), 0);
const stageRank = (s) => STAGES.indexOf(s);

function groupBy(rows, keyFn) {
  const m = new Map();
  for (const r of rows) { const k = keyFn(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
  return m;
}

/**
 * Attempts: one row per source touch (attempt_id) with what followed it, as of the cutoff.
 * seq_no is the order of that touch for the same contact within the same campaign (1 = first approach).
 */
export function buildAttempts(interactions, cutoff) {
  const within = (interactions || []).filter((i) => { const t = ts(i.occurred_at); return t != null && t <= cutoff; });
  const byAttempt = groupBy(within, (i) => i.attempt_id);
  const attempts = [];
  for (const [attempt_id, rows] of byAttempt) {
    rows.sort((a, b) => ts(a.occurred_at) - ts(b.occurred_at));
    const root = rows.find((r) => ROOT_EVENTS.includes(r.event_type) && !r.origin_interaction_id) || rows.find((r) => ROOT_EVENTS.includes(r.event_type));
    if (!root) continue; // follow-on events whose root is after the cutoff cannot exist; skip defensively
    const reply = rows.find((r) => r.event_type === 'replied');
    const held = rows.find((r) => r.event_type === 'meeting_held');
    attempts.push({
      attempt_id,
      root_event: root.event_type,
      started_at: root.occurred_at,
      _t: ts(root.occurred_at),
      brand_id: root.brand_id, brand_name: root.brand_name,
      contact_id: root.contact_id, contact_name: root.contact_name,
      sponsor_campaign_id: root.sponsor_campaign_id, campaign_name: root.campaign_name,
      channel: root.channel, owner_id: root.owner_id,
      delivered: rows.some((r) => r.event_type === 'delivered') ? 1 : 0,
      replied: reply ? 1 : 0,
      reply_outcome: reply ? reply.outcome : null,
      replied_at: reply ? reply.occurred_at : null,
      meeting_booked: rows.some((r) => r.event_type === 'meeting_booked') ? 1 : 0,
      meeting_held: held ? 1 : 0,
      meeting_held_at: held ? held.occurred_at : null,
      opted_out: rows.some((r) => r.event_type === 'opt_out') ? 1 : 0,
      seq_no: 1,
    });
  }
  attempts.sort((a, b) => a._t - b._t || String(a.attempt_id).localeCompare(String(b.attempt_id)));
  const counter = new Map();
  for (const a of attempts) {
    const k = `${a.contact_id}|${a.sponsor_campaign_id}`;
    const n = (counter.get(k) || 0) + 1;
    counter.set(k, n);
    a.seq_no = n;
  }
  return attempts;
}

/** Current state of every opportunity as of the cutoff, joined to its static record. */
export function opportunityStates(tables, cutoff, horizon) {
  const latest = latestVersions(tables.opportunity_history, 'opportunity_id', cutoff);
  const versionsByOpp = groupBy((tables.opportunity_history || []).filter((h) => { const t = ts(h.effective_at); return t != null && t <= cutoff; }), (h) => h.opportunity_id);
  const out = [];
  for (const o of tables.opportunities || []) {
    const created = ts(o.created_at);
    if (created != null && created > cutoff) continue;
    const cur = latest.get(o.opportunity_id) || null;
    const versions = versionsByOpp.get(o.opportunity_id) || [];
    let maxRank = -1;
    let everConfirmed = false;
    let firstConfirmedAt = null;
    for (const v of versions) {
      const r = stageRank(v.stage);
      if (r > maxRank) maxRank = r;
      if (v.stage === 'partner_confirmed') {
        everConfirmed = true;
        const t = ts(v.effective_at);
        if (firstConfirmedAt == null || t < firstConfirmedAt) firstConfirmedAt = t;
      }
    }
    const stage = cur ? cur.stage : null;
    const stageSince = cur ? ts(cur.effective_at) : null;
    const isOpen = OPEN_STAGES.includes(stage);
    out.push({
      opportunity_id: o.opportunity_id,
      opportunity_name: o.opportunity_name,
      brand_id: o.brand_id, brand_name: o.brand_name,
      primary_contact_id: o.primary_contact_id, primary_contact_name: o.primary_contact_name,
      sponsor_campaign_id: o.sponsor_campaign_id, originating_campaign_name: o.originating_campaign_name,
      support_type: o.support_type || 'cash',
      created_at: o.created_at,
      stage,
      stage_since: cur ? cur.effective_at : null,
      proposed_value_inr: cur ? Number(cur.proposed_value_inr) || 0 : 0,
      confirmed_value_inr: cur && cur.stage === 'partner_confirmed' ? Number(cur.confirmed_value_inr) || 0 : 0,
      owner_id: cur ? cur.owner_id : null, owner_name: cur ? cur.owner_name : null,
      versions: versions.length,
      max_stage_reached: maxRank >= 0 ? STAGES[maxRank] : null,
      reached_proposal: maxRank >= stageRank('proposal_sent'),
      reached_negotiating: maxRank >= stageRank('negotiating'),
      ever_confirmed: everConfirmed,
      first_confirmed_at: firstConfirmedAt != null ? istIso(firstConfirmedAt) : null,
      is_open: isOpen,
      idle_days: isOpen && stageSince != null ? Math.floor((horizon - stageSince) / DAY) : null,
      age_days: created != null ? Math.floor((horizon - created) / DAY) : null,
    });
  }
  return out;
}

/** Current qualification of every brand as of the cutoff. */
export function brandStates(tables, cutoff, horizon, attempts, oppStates) {
  const latest = latestVersions(tables.brand_qualification_history, 'brand_id', cutoff);
  const attemptsByBrand = groupBy(attempts, (a) => a.brand_id);
  const oppsByBrand = groupBy(oppStates, (o) => o.brand_id);
  const out = [];
  for (const b of tables.brands || []) {
    const created = ts(b.created_at);
    if (created != null && created > cutoff) continue;
    const q = latest.get(b.brand_id) || null;
    const at = attemptsByBrand.get(b.brand_id) || [];
    const op = oppsByBrand.get(b.brand_id) || [];
    const since = q ? ts(q.effective_at) : null;
    out.push({
      brand_id: b.brand_id, brand_name: b.brand_name, industry: b.industry,
      owner_id: b.owner_id, owner_name: b.owner_name, created_at: b.created_at,
      qualification_status: q ? q.qualification_status : null,
      qualification_reason: q ? q.reason : null,
      qualification_source_campaign_id: q ? q.sponsor_campaign_id : null,
      qualification_source_campaign_name: q ? q.source_campaign_name : null,
      status_since: q ? q.effective_at : null,
      days_in_status: since != null ? Math.floor((horizon - since) / DAY) : null,
      first_touch_campaign_id: at.length ? at[0].sponsor_campaign_id : null,
      first_touch_at: at.length ? at[0].started_at : null,
      attempts: at.length,
      touched: at.length > 0 ? 1 : 0,
      replied: at.some((a) => a.replied) ? 1 : 0,
      positive_reply: at.some((a) => a.reply_outcome === 'positive') ? 1 : 0,
      meeting_held: at.some((a) => a.meeting_held) ? 1 : 0,
      opted_out_contacts: at.filter((a) => a.opted_out).length,
      opportunities: op.length,
      has_open_opportunity: op.some((o) => o.is_open) ? 1 : 0,
      reached_proposal: op.some((o) => o.reached_proposal) ? 1 : 0,
      confirmed_partner: op.some((o) => o.stage === 'partner_confirmed') ? 1 : 0,
    });
  }
  return out;
}

export function targetAsOf(tables, cutoff) {
  let best = null;
  for (const t of tables.targets || []) {
    const e = ts(t.effective_at);
    if (e == null || e > cutoff) continue;
    if (!best || e > ts(best.effective_at)) best = t;
  }
  return best;
}

/** Sum of receipts in the app's collections ledger at or before the cutoff. */
export function cashAsOf(app, cutoff) {
  const pays = (app && app.payments) || [];
  let invoiced = 0; let received = 0; let nInv = 0; let nRec = 0;
  const byOpp = new Map();
  for (const p of pays) {
    const t = ts(`${String(p.date).slice(0, 10)}T12:00:00+05:30`);
    if (t == null || t > cutoff) continue;
    const amt = Number(p.amount_inr) || 0;
    const e = byOpp.get(p.opportunity_id) || { invoiced: 0, received: 0 };
    if (p.kind === 'invoice') { invoiced += amt; nInv++; e.invoiced += amt; } else { received += amt; nRec++; e.received += amt; }
    byOpp.set(p.opportunity_id, e);
  }
  // Outstanding is judged partner by partner: a receipt from one partner does not settle another's invoice.
  let outstanding = 0;
  for (const e of byOpp.values()) outstanding += Math.max(0, e.invoiced - e.received);
  return { invoiced_inr: invoiced, received_inr: received, invoices: nInv, receipts: nRec, outstanding_inr: outstanding, by_opportunity: byOpp, has_records: nInv + nRec > 0 };
}

// ---------- campaign metrics and status rules ----------

export const DEFAULT_RULES = {
  min_first_attempts: 10,          // below this, leading indicators are "not enough data"
  positive_rate_scale: 0.5,        // positive replies / first attempts
  positive_rate_stop: 0.15,
  meeting_rate_scale: 0.4,         // brands with a meeting held / brands touched
  meeting_rate_stop: 0.1,
  min_mature_opps: 5,              // opportunities at least `mature_days` old, or already closed
  mature_days: 14,
  win_rate_scale: 0.5,             // confirmed / mature opportunities
  win_rate_stop: 0.2,
  stall_days: 14,                  // an open opportunity idle longer than this is "stalled"
  unworked_days: 3,                // a qualified brand with no opportunity after this many days is "unworked"
};

function verdict(value, n, minN, scaleAt, stopAt) {
  if (value == null || n < minN) return 'insufficient';
  if (value >= scaleAt) return 'scale';
  if (value < stopAt) return 'stop';
  return 'change';
}

export function campaignStatus(m, rules = DEFAULT_RULES) {
  const R = { ...DEFAULT_RULES, ...(rules || {}) };
  const indicators = [
    { key: 'positive_rate_first', label: 'Positive replies per first approach', kind: 'leading', value: m.positive_rate_first, n: m.first_attempts, min_n: R.min_first_attempts, scale_at: R.positive_rate_scale, stop_below: R.positive_rate_stop },
    { key: 'meeting_rate', label: 'Brands reaching a meeting', kind: 'leading', value: m.meeting_rate, n: m.brands_touched, min_n: R.min_first_attempts, scale_at: R.meeting_rate_scale, stop_below: R.meeting_rate_stop },
    { key: 'mature_win_rate', label: `Win rate on opportunities ${R.mature_days}+ days old`, kind: 'lagging', value: m.mature_win_rate, n: m.mature_opps, min_n: R.min_mature_opps, scale_at: R.win_rate_scale, stop_below: R.win_rate_stop },
  ].map((i) => ({ ...i, verdict: verdict(i.value, i.n, i.min_n, i.scale_at, i.stop_below) }));
  const lag = indicators[2];
  const lead = indicators.slice(0, 2).filter((i) => i.verdict !== 'insufficient');
  let status; let basis;
  if (lag.verdict !== 'insufficient') {
    // Outcome evidence exists: it decides. Good replies with no closed deals is still a "stop".
    status = lag.verdict; basis = 'lagging';
    if (lag.verdict === 'scale' && lead.some((i) => i.verdict === 'stop')) status = 'change';
  } else if (lead.length) {
    const order = { stop: 0, change: 1, scale: 2 };
    status = lead.map((i) => i.verdict).sort((a, b) => order[a] - order[b])[0];
    basis = 'leading';
    if (status === 'scale') status = 'scale_test'; // promising, but no closed-deal evidence yet
  } else { status = 'insufficient'; basis = 'none'; }
  return { status, basis, indicators };
}

export function campaignMetrics(tables, app, cutoff, horizon, attempts, oppStates, brandSt, rules) {
  const R = { ...DEFAULT_RULES, ...(rules || {}) };
  const ids = new Set((tables.sponsor_campaigns || []).map((c) => c.sponsor_campaign_id));
  for (const a of attempts) ids.add(a.sponsor_campaign_id);
  for (const o of oppStates) ids.add(o.sponsor_campaign_id);
  const meta = new Map((tables.sponsor_campaigns || []).map((c) => [c.sponsor_campaign_id, c]));
  const plans = new Map(((app && app.campaign_plans) || []).map((p) => [p.sponsor_campaign_id, p]));
  const interactions = (tables.sponsor_interactions || []).filter((i) => { const t = ts(i.occurred_at); return t != null && t <= cutoff; });
  const out = [];
  for (const id of ids) {
    if (id == null) continue;
    const c = meta.get(id) || {};
    const at = attempts.filter((a) => a.sponsor_campaign_id === id);
    const it = interactions.filter((i) => i.sponsor_campaign_id === id);
    const first = at.filter((a) => a.seq_no === 1);
    const follow = at.filter((a) => a.seq_no > 1);
    const brandsTouched = new Set(at.map((a) => a.brand_id));
    const brandsMeeting = new Set(at.filter((a) => a.meeting_held).map((a) => a.brand_id));
    const ops = oppStates.filter((o) => o.sponsor_campaign_id === id);
    const confirmed = ops.filter((o) => o.stage === 'partner_confirmed');
    const open = ops.filter((o) => o.is_open);
    const mature = ops.filter((o) => !o.is_open || (o.age_days != null && o.age_days >= R.mature_days));
    const qualified = brandSt.filter((b) => b.qualification_status === 'qualified' && b.qualification_source_campaign_id === id);
    const plan = plans.get(id) || {};
    const spend = plan.spend_to_date_inr === '' || plan.spend_to_date_inr == null ? null : Number(plan.spend_to_date_inr);
    const m = {
      sponsor_campaign_id: id,
      campaign_name: c.campaign_name || at[0]?.campaign_name || ops[0]?.originating_campaign_name || id,
      channel: c.channel || at[0]?.channel || null,
      owner_id: c.owner_id || null, owner_name: c.owner_name || null,
      objective: c.objective || null, audience: c.audience || null,
      planned_start_at: c.planned_start_at || null, planned_end_at: c.planned_end_at || null,
      interaction_rows: it.length,
      attempts: at.length,
      first_attempts: first.length,
      followup_attempts: follow.length,
      outreach_sent: it.filter((i) => i.event_type === 'outreach_sent').length,
      introductions_received: it.filter((i) => i.event_type === 'introduction_received').length,
      web_inbound: it.filter((i) => i.event_type === 'web_inbound').length,
      delivered: it.filter((i) => i.event_type === 'delivered').length,
      replies: at.filter((a) => a.replied).length,
      replies_on_first: first.filter((a) => a.replied).length,
      replies_on_followup: follow.filter((a) => a.replied).length,
      positive_replies: at.filter((a) => a.reply_outcome === 'positive').length,
      neutral_replies: at.filter((a) => a.reply_outcome === 'neutral').length,
      not_interested: at.filter((a) => a.reply_outcome === 'not_interested').length,
      wrong_contact: at.filter((a) => a.reply_outcome === 'wrong_contact').length,
      meetings_booked: at.filter((a) => a.meeting_booked).length,
      meetings_held: at.filter((a) => a.meeting_held).length,
      opt_outs: at.filter((a) => a.opted_out).length,
      brands_touched: brandsTouched.size,
      contacts_touched: new Set(at.map((a) => a.contact_id)).size,
      brands_replied: new Set(at.filter((a) => a.replied).map((a) => a.brand_id)).size,
      brands_positive: new Set(at.filter((a) => a.reply_outcome === 'positive').map((a) => a.brand_id)).size,
      brands_meeting_held: brandsMeeting.size,
      qualified_brands: qualified.length,
      qualified_without_opportunity: qualified.filter((b) => b.opportunities === 0).length,
      opportunities: ops.length,
      opps_reached_proposal: ops.filter((o) => o.reached_proposal).length,
      opps_open: open.length,
      opps_open_stalled: open.filter((o) => o.idle_days != null && o.idle_days > R.stall_days).length,
      opps_lost: ops.filter((o) => o.stage === 'lost').length,
      opps_withdrawn: ops.filter((o) => o.stage === 'withdrawn').length,
      confirmed_partnerships: confirmed.length,
      confirmed_value_inr: sum(confirmed, (o) => o.confirmed_value_inr),
      confirmed_cash_value_inr: sum(confirmed.filter((o) => o.support_type === 'cash'), (o) => o.confirmed_value_inr),
      open_pipeline_inr: sum(open, (o) => o.proposed_value_inr),
      mature_opps: mature.length,
      status_decision: plan.decision || null,
      decision_note: plan.decision_note || null,
      run_state: plan.run_state || 'active',
      budget_planned_inr: plan.budget_planned_inr === '' || plan.budget_planned_inr == null ? null : Number(plan.budget_planned_inr),
      spend_to_date_inr: spend,
    };
    m.reply_rate_first = rate(m.replies_on_first, m.first_attempts);
    m.reply_rate_followup = rate(m.replies_on_followup, m.followup_attempts);
    m.positive_rate_first = rate(first.filter((a) => a.reply_outcome === 'positive').length, m.first_attempts);
    m.meeting_rate = rate(m.brands_meeting_held, m.brands_touched);
    m.opp_win_rate = rate(m.confirmed_partnerships, m.opportunities);
    m.mature_win_rate = rate(mature.filter((o) => o.stage === 'partner_confirmed').length, mature.length);
    m.confirmed_value_per_brand_touched = rate(m.confirmed_value_inr, m.brands_touched);
    m.cost_per_meeting_inr = spend != null && m.meetings_held > 0 ? spend / m.meetings_held : null;
    m.cost_per_confirmed_inr = spend != null && m.confirmed_partnerships > 0 ? spend / m.confirmed_partnerships : null;
    const st = campaignStatus(m, R);
    m.rule_status = st.status; m.rule_basis = st.basis; m.indicators = st.indicators;
    out.push(m);
  }
  out.sort((a, b) => String(a.sponsor_campaign_id).localeCompare(String(b.sponsor_campaign_id)));
  return out;
}

// ---------- the snapshot: everything the product shows for one as-of date ----------

export function snapshot(tables, app = {}, asOf = 'latest', opts = {}) {
  const cutoff = cutoffMs(asOf);
  const horizon = horizonMs(tables, asOf);
  const rules = { ...DEFAULT_RULES, ...((app && app.rules) || {}) };
  const ev = eventInfo(tables);
  const attempts = buildAttempts(tables.sponsor_interactions, cutoff);
  const opps = opportunityStates(tables, cutoff, horizon);
  const brands = brandStates(tables, cutoff, horizon, attempts, opps);
  const interactions = (tables.sponsor_interactions || []).filter((i) => { const t = ts(i.occurred_at); return t != null && t <= cutoff; });
  const contacts = (tables.contacts || []).filter((c) => { const t = ts(c.created_at); return t == null || t <= cutoff; });
  const target = targetAsOf(tables, cutoff);
  const cash = cashAsOf(app, cutoff);
  const campaigns = campaignMetrics(tables, app, cutoff, horizon, attempts, opps, brands, rules);

  const count = (arr, f) => arr.filter(f).length;
  const ev_count = (type) => count(interactions, (i) => i.event_type === type);
  const confirmed = opps.filter((o) => o.stage === 'partner_confirmed');
  const open = opps.filter((o) => o.is_open);
  const qual = {}; for (const s of QUAL_STATUSES) qual[s] = count(brands, (b) => b.qualification_status === s);
  qual.no_record = count(brands, (b) => b.qualification_status == null);
  const byStage = {}; for (const s of [...STAGES, ...CLOSED_STAGES]) byStage[s] = count(opps, (o) => o.stage === s);
  const valueByStage = {}; for (const s of OPEN_STAGES) valueByStage[s] = sum(opps.filter((o) => o.stage === s), (o) => o.proposed_value_inr);

  const funnel = {
    brands_researched: brands.length,
    brands_touched: count(brands, (b) => b.touched),
    brands_replied: count(brands, (b) => b.replied),
    brands_positive_reply: count(brands, (b) => b.positive_reply),
    brands_meeting_held: count(brands, (b) => b.meeting_held),
    brands_qualified_now: qual.qualified,
    brands_with_opportunity: count(brands, (b) => b.opportunities > 0),
    opportunities_created: opps.length,
    opportunities_reached_proposal: count(opps, (o) => o.reached_proposal),
    opportunities_reached_negotiating: count(opps, (o) => o.reached_negotiating),
    opportunities_ever_confirmed: count(opps, (o) => o.ever_confirmed),
    confirmed_partnerships_now: confirmed.length,
  };

  const value = {
    confirmed_value_inr: sum(confirmed, (o) => o.confirmed_value_inr),
    confirmed_cash_type_inr: sum(confirmed.filter((o) => o.support_type === 'cash'), (o) => o.confirmed_value_inr),
    confirmed_in_kind_inr: sum(confirmed.filter((o) => o.support_type !== 'cash'), (o) => o.confirmed_value_inr),
    confirmed_cash_type_count: count(confirmed, (o) => o.support_type === 'cash'),
    confirmed_in_kind_count: count(confirmed, (o) => o.support_type !== 'cash'),
    average_confirmed_inr: confirmed.length ? sum(confirmed, (o) => o.confirmed_value_inr) / confirmed.length : null,
    open_pipeline_inr: sum(open, (o) => o.proposed_value_inr),
    open_pipeline_by_stage_inr: valueByStage,
    lost_or_withdrawn_proposed_inr: sum(opps.filter((o) => CLOSED_STAGES.includes(o.stage)), (o) => o.proposed_value_inr),
  };

  const stalled = open.filter((o) => o.idle_days != null && o.idle_days > rules.stall_days).sort((a, b) => b.proposed_value_inr - a.proposed_value_inr);
  const unworked = brands.filter((b) => b.qualification_status === 'qualified' && b.opportunities === 0 && (b.days_in_status ?? 0) >= rules.unworked_days)
    .sort((a, b) => (b.days_in_status ?? 0) - (a.days_in_status ?? 0));
  const oppsOnUnqualified = open.filter((o) => { const b = brands.find((x) => x.brand_id === o.brand_id); return b && b.qualification_status !== 'qualified'; });

  const followups = [];
  for (const c of campaigns) {
    const at = attempts.filter((a) => a.sponsor_campaign_id === c.sponsor_campaign_id);
    const bySeq = groupBy(at, (a) => a.seq_no);
    for (const [seq, rows] of [...bySeq].sort((a, b) => a[0] - b[0])) {
      followups.push({ sponsor_campaign_id: c.sponsor_campaign_id, campaign_name: c.campaign_name, seq_no: seq, attempts: rows.length, replies: rows.filter((r) => r.replied).length, positive_replies: rows.filter((r) => r.reply_outcome === 'positive').length });
    }
  }

  const daysToEvent = ev.starts_ms != null ? Math.ceil((ev.starts_ms - horizon) / DAY) : null;
  const snap = {
    as_of: asOf && asOf !== 'latest' ? asOf : 'latest',
    as_of_label: asOf && asOf !== 'latest' ? `${asOf} (end of day, IST)` : `latest (data to ${istDate(horizon)})`,
    horizon_date: istDate(horizon),
    days_to_event: daysToEvent,
    event: ev,
    rules,
    counts: {
      contacts: contacts.length,
      contacts_touched: new Set(attempts.map((a) => a.contact_id)).size,
      interaction_rows: interactions.length,
      attempts: attempts.length,
      first_attempts: count(attempts, (a) => a.seq_no === 1),
      followup_attempts: count(attempts, (a) => a.seq_no > 1),
      outreach_sent: ev_count('outreach_sent'),
      delivered: ev_count('delivered'),
      introductions_received: ev_count('introduction_received'),
      web_inbound: ev_count('web_inbound'),
      replies: ev_count('replied'),
      positive_replies: count(interactions, (i) => i.event_type === 'replied' && i.outcome === 'positive'),
      neutral_replies: count(interactions, (i) => i.event_type === 'replied' && i.outcome === 'neutral'),
      not_interested_replies: count(interactions, (i) => i.event_type === 'replied' && i.outcome === 'not_interested'),
      meetings_booked: ev_count('meeting_booked'),
      meetings_held: ev_count('meeting_held'),
      opt_outs: ev_count('opt_out'),
    },
    funnel,
    qualification: qual,
    opportunities_by_stage: byStage,
    opportunities_open: open.length,
    value,
    target: target ? {
      version: target.target_version, effective_at: target.effective_at,
      qualified_brands_goal: Number(target.qualified_brands_goal) || 0,
      confirmed_partnerships_goal: Number(target.confirmed_partnerships_goal) || 0,
      qualified_brands_actual: qual.qualified,
      confirmed_partnerships_actual: confirmed.length,
      qualified_gap: (Number(target.qualified_brands_goal) || 0) - qual.qualified,
      confirmed_gap: (Number(target.confirmed_partnerships_goal) || 0) - confirmed.length,
      qualified_attainment: rate(qual.qualified, Number(target.qualified_brands_goal) || 0),
      confirmed_attainment: rate(confirmed.length, Number(target.confirmed_partnerships_goal) || 0),
    } : null,
    cash: { received_inr: cash.received_inr, invoiced_inr: cash.invoiced_inr, outstanding_inr: cash.outstanding_inr, receipts: cash.receipts, invoices: cash.invoices, has_records: cash.has_records,
      note: cash.has_records ? 'From the app collections ledger (entered by the team). Not in the source dataset.' : 'No receipts recorded. The source dataset reports partnership value, not bank receipts.' },
    campaigns,
    followups,
    diagnostics: {
      stalled_opportunities: stalled,
      stalled_value_inr: sum(stalled, (o) => o.proposed_value_inr),
      unworked_qualified_brands: unworked,
      open_opportunities_on_unqualified_brands: oppsOnUnqualified,
      contacts_never_touched: contacts.length - new Set(attempts.map((a) => a.contact_id)).size,
      followup_attempts: count(attempts, (a) => a.seq_no > 1),
      followup_replies: count(attempts, (a) => a.seq_no > 1 && a.replied),
    },
  };
  if (opts.withRows) { snap.rows = { attempts, opportunities: opps, brands, interactions }; }
  return snap;
}

// ---------- bottleneck: where the pipeline loses the most ----------

export function stageConversion(snap) {
  const f = snap.funnel;
  const steps = [
    ['Brands researched', f.brands_researched],
    ['Brands touched', f.brands_touched],
    ['Brands that replied', f.brands_replied],
    ['Brands with a positive reply', f.brands_positive_reply],
    ['Brands with a meeting held', f.brands_meeting_held],
    ['Opportunities created', f.opportunities_created],
    ['Opportunities with a proposal sent', f.opportunities_reached_proposal],
    ['Opportunities in negotiation or beyond', f.opportunities_reached_negotiating],
    ['Confirmed partnerships (current)', f.confirmed_partnerships_now],
  ];
  const out = steps.map(([label, n], i) => ({ label, n, from_previous: i ? rate(n, steps[i - 1][1]) : null, drop: i ? steps[i - 1][1] - n : null }));
  let worst = null;
  for (const s of out.slice(1)) {
    if (s.from_previous == null || s.label === 'Opportunities created') continue; // different population: brands -> opportunities
    if (!worst || s.from_previous < worst.from_previous) worst = s;
  }
  return { steps: out, biggest_drop: worst };
}

// ---------- timeline: day-by-day state for charts and "what changed" ----------

export function timeline(tables, app = {}, fromDate, toDate) {
  const ev = eventInfo(tables);
  const start = fromDate || ev.history_start;
  const end = toDate || ev.history_end;
  if (!start || !end) return [];
  const days = [];
  for (let d = start; d <= end; d = addDays(d, 1)) days.push(d);
  const qv = (tables.brand_qualification_history || []).map((r) => ({ t: ts(r.effective_at), id: r.history_id, e: r.brand_id, s: r.qualification_status })).filter((r) => r.t != null).sort((a, b) => a.t - b.t || String(a.id).localeCompare(String(b.id)));
  const ov = (tables.opportunity_history || []).map((r) => ({ t: ts(r.effective_at), id: r.history_id, e: r.opportunity_id, s: r.stage, v: Number(r.confirmed_value_inr) || 0 })).filter((r) => r.t != null).sort((a, b) => a.t - b.t || String(a.id).localeCompare(String(b.id)));
  const supp = new Map((tables.opportunities || []).map((o) => [o.opportunity_id, o.support_type || 'cash']));
  const known = new Set((tables.opportunities || []).map((o) => o.opportunity_id));
  const its = (tables.sponsor_interactions || []).map((r) => ({ t: ts(r.occurred_at), type: r.event_type, outcome: r.outcome })).filter((r) => r.t != null).sort((a, b) => a.t - b.t);
  const pays = ((app && app.payments) || []).filter((p) => p.kind !== 'invoice').map((p) => ({ t: ts(`${String(p.date).slice(0, 10)}T12:00:00+05:30`), a: Number(p.amount_inr) || 0 })).filter((p) => p.t != null).sort((a, b) => a.t - b.t);
  const targets = (tables.targets || []).map((t) => ({ t: ts(t.effective_at), q: Number(t.qualified_brands_goal) || 0, c: Number(t.confirmed_partnerships_goal) || 0 })).filter((t) => t.t != null).sort((a, b) => a.t - b.t);
  const qState = new Map(); const oState = new Map();
  let qi = 0; let oi = 0; let ii = 0; let pi = 0; let ti = 0;
  let touches = 0; let replies = 0; let meetings = 0; let positive = 0; let cash = 0; let tgt = null;
  const out = [];
  for (const d of days) {
    const c = cutoffMs(d);
    while (qi < qv.length && qv[qi].t <= c) { qState.set(qv[qi].e, qv[qi].s); qi++; }
    while (oi < ov.length && ov[oi].t <= c) { if (known.has(ov[oi].e)) oState.set(ov[oi].e, ov[oi]); oi++; }
    while (ii < its.length && its[ii].t <= c) {
      const x = its[ii];
      if (ROOT_EVENTS.includes(x.type)) touches++;
      if (x.type === 'replied') { replies++; if (x.outcome === 'positive') positive++; }
      if (x.type === 'meeting_held') meetings++;
      ii++;
    }
    while (pi < pays.length && pays[pi].t <= c) { cash += pays[pi].a; pi++; }
    while (ti < targets.length && targets[ti].t <= c) { tgt = targets[ti]; ti++; }
    let qualified = 0; for (const s of qState.values()) if (s === 'qualified') qualified++;
    let confirmed = 0; let value = 0; let cashValue = 0;
    for (const [id, s] of oState) if (s.s === 'partner_confirmed') { confirmed++; value += s.v; if (supp.get(id) === 'cash') cashValue += s.v; }
    out.push({ date: d, qualified_brands: qualified, confirmed_partnerships: confirmed, confirmed_value_inr: value, confirmed_cash_type_inr: cashValue,
      touches_cum: touches, replies_cum: replies, positive_replies_cum: positive, meetings_held_cum: meetings, cash_received_inr: cash,
      qualified_goal: tgt ? tgt.q : null, confirmed_goal: tgt ? tgt.c : null });
  }
  return out;
}

/** What changed between two dates, overall and per campaign: the "what is driving this" view. */
export function compareDates(tables, app, dateA, dateB) {
  const a = snapshot(tables, app, dateA, { withRows: true });
  const b = snapshot(tables, app, dateB, { withRows: true });
  const d = (x, y) => (y ?? 0) - (x ?? 0);
  const overall = {
    qualified_brands: d(a.qualification.qualified, b.qualification.qualified),
    confirmed_partnerships: d(a.funnel.confirmed_partnerships_now, b.funnel.confirmed_partnerships_now),
    confirmed_value_inr: d(a.value.confirmed_value_inr, b.value.confirmed_value_inr),
    open_pipeline_inr: d(a.value.open_pipeline_inr, b.value.open_pipeline_inr),
    attempts: d(a.counts.attempts, b.counts.attempts),
    replies: d(a.counts.replies, b.counts.replies),
    meetings_held: d(a.counts.meetings_held, b.counts.meetings_held),
    opportunities_created: d(a.funnel.opportunities_created, b.funnel.opportunities_created),
  };
  const before = new Map(a.rows.opportunities.map((o) => [o.opportunity_id, o]));
  const moves = [];
  for (const o of b.rows.opportunities) {
    const p = before.get(o.opportunity_id);
    if (!p) moves.push({ opportunity_id: o.opportunity_id, brand_name: o.brand_name, campaign: o.originating_campaign_name, from: '(new)', to: o.stage, value_inr: o.stage === 'partner_confirmed' ? o.confirmed_value_inr : o.proposed_value_inr });
    else if (p.stage !== o.stage) moves.push({ opportunity_id: o.opportunity_id, brand_name: o.brand_name, campaign: o.originating_campaign_name, from: p.stage, to: o.stage, value_inr: o.stage === 'partner_confirmed' ? o.confirmed_value_inr : o.proposed_value_inr });
  }
  const camp = b.campaigns.map((cb) => {
    const ca = a.campaigns.find((x) => x.sponsor_campaign_id === cb.sponsor_campaign_id) || {};
    return { sponsor_campaign_id: cb.sponsor_campaign_id, campaign_name: cb.campaign_name,
      attempts: d(ca.attempts, cb.attempts), replies: d(ca.replies, cb.replies), meetings_held: d(ca.meetings_held, cb.meetings_held),
      qualified_brands: d(ca.qualified_brands, cb.qualified_brands), opportunities: d(ca.opportunities, cb.opportunities),
      confirmed_partnerships: d(ca.confirmed_partnerships, cb.confirmed_partnerships), confirmed_value_inr: d(ca.confirmed_value_inr, cb.confirmed_value_inr) };
  });
  return { from: a.as_of_label, to: b.as_of_label, overall, by_campaign: camp, opportunity_moves: moves };
}

// ---------- projection: where the season lands if nothing changes ----------

export const DEFAULT_ASSUMPTIONS = {
  // Chance that an open opportunity becomes a confirmed partnership, by current stage,
  // when it has moved within `fresh_days`. Defaults are the 2025 season's stage-to-confirmed rates.
  win_prob_prospecting: 0.43,
  win_prob_contacted: 0.48,
  win_prob_proposal_sent: 0.54,
  win_prob_negotiating: 0.64,
  fresh_days: 14,
  stale_multiplier: 0.05,      // an opportunity idle longer than fresh_days keeps 5% of its chance
  signing_cutoff_days: 7,      // deals must sign this many days before the fest to count
  runrate_window_days: 21,     // new opportunities per day is measured over this trailing window
  advance_share: 0.0,          // share of cash-type value on pay-on-signing terms (0 = last year's practice, unknown)
  payment_lag_days: 30,        // everyone else pays this many days after confirmation
  slippage: 0.03,              // share of due cash that still misses the date
  use_observed_win_rates: true, // replace default odds with a campaign's own win rate once it has enough finished deals
};

export function projection(tables, app = {}, asOf = 'latest', snap = null) {
  const A = { ...DEFAULT_ASSUMPTIONS, ...((app && app.assumptions) || {}) };
  const s = snap && snap.rows ? snap : snapshot(tables, app, asOf, { withRows: true });
  const horizon = horizonMs(tables, asOf);
  const ev = s.event;
  const daysToEvent = ev.starts_ms != null ? (ev.starts_ms - horizon) / DAY : null;
  const sellingDaysLeft = daysToEvent == null ? 0 : Math.max(0, daysToEvent - A.signing_cutoff_days);
  const open = s.rows.opportunities.filter((o) => o.is_open);
  const confirmed = s.rows.opportunities.filter((o) => o.stage === 'partner_confirmed');
  const avgValue = s.value.average_confirmed_inr || (open.length ? sum(open, (o) => o.proposed_value_inr) / open.length : 0);

  // Evidence beats priors: once a campaign has enough finished opportunities, its own observed
  // win rate replaces the default stage odds for the deals it sourced.
  const observed = new Map();
  let matureAll = 0; let matureWon = 0;
  for (const c of s.campaigns) {
    if (c.mature_opps >= s.rules.min_mature_opps && c.mature_win_rate != null) observed.set(c.sponsor_campaign_id, c.mature_win_rate);
    matureAll += c.mature_opps; matureWon += Math.round((c.mature_win_rate || 0) * c.mature_opps);
  }
  const overallObserved = A.use_observed_win_rates && matureAll >= s.rules.min_mature_opps ? matureWon / matureAll : null;

  let expDeals = 0; let expValue = 0; let expCashValue = 0;
  const detail = [];
  for (const o of open) {
    let p = A[`win_prob_${o.stage}`] ?? 0;
    let basis = 'default stage odds (assumption)';
    if (A.use_observed_win_rates && observed.has(o.sponsor_campaign_id)) { p = observed.get(o.sponsor_campaign_id); basis = "originating campaign's observed win rate"; }
    const stale = o.idle_days != null && o.idle_days > A.fresh_days;
    if (stale) p *= A.stale_multiplier;
    if (sellingDaysLeft <= 0) p = 0;
    expDeals += p; expValue += p * o.proposed_value_inr;
    if (o.support_type === 'cash') expCashValue += p * o.proposed_value_inr;
    detail.push({ opportunity_id: o.opportunity_id, brand_name: o.brand_name, stage: o.stage, idle_days: o.idle_days, stale, win_probability: p, basis, proposed_value_inr: o.proposed_value_inr });
  }
  // New opportunities still to come: each campaign's recent creation rate, weighted by how its deals have actually ended.
  const windowStart = horizon - A.runrate_window_days * DAY;
  const recent = s.rows.opportunities.filter((o) => { const t = ts(o.created_at); return t != null && t > windowStart; });
  const perDay = recent.length / A.runrate_window_days;
  const fallbackWin = overallObserved != null ? overallObserved : A.win_prob_prospecting;
  let newDeals = 0;
  for (const o of recent) {
    const p = A.use_observed_win_rates && observed.has(o.sponsor_campaign_id) ? observed.get(o.sponsor_campaign_id) : fallbackWin;
    newDeals += (p / A.runrate_window_days) * sellingDaysLeft;
  }
  const newWin = recent.length && sellingDaysLeft > 0 ? newDeals / (perDay * sellingDaysLeft) : fallbackWin;
  const cashShare = s.value.confirmed_value_inr > 0 ? s.value.confirmed_cash_type_inr / s.value.confirmed_value_inr : 0.9;
  const projectedDeals = confirmed.length + expDeals + newDeals;
  const projectedValue = s.value.confirmed_value_inr + expValue + newDeals * avgValue;
  const projectedCashType = s.value.confirmed_cash_type_inr + expCashValue + newDeals * avgValue * cashShare;

  // Cash that can land before the fest under the stated payment terms (an assumption, never a fact).
  let collectible = 0;
  for (const o of confirmed) {
    if (o.support_type !== 'cash') continue;
    const signed = ts(o.first_confirmed_at) ?? ts(o.stage_since);
    const due = signed + A.payment_lag_days * DAY;
    const onLag = ev.starts_ms != null && due <= ev.starts_ms ? 1 : 0;
    collectible += o.confirmed_value_inr * (A.advance_share + (1 - A.advance_share) * onLag) * (1 - A.slippage);
  }
  const futureCash = (expCashValue + newDeals * avgValue * cashShare) * A.advance_share * (1 - A.slippage);
  return {
    as_of: s.as_of_label,
    assumptions: A,
    days_to_event: daysToEvent == null ? null : Math.ceil(daysToEvent),
    selling_days_left: Math.floor(sellingDaysLeft),
    confirmed_now: confirmed.length,
    expected_from_open_pipeline: expDeals,
    expected_from_new_opportunities: newDeals,
    new_opportunities_per_week: perDay * 7,
    win_rate_used_for_new_opportunities: newWin,
    win_rate_basis: overallObserved != null ? `observed so far: ${matureWon} won of ${matureAll} finished or ${s.rules.mature_days}+ day old opportunities` : 'default odds (assumption): too few finished opportunities to measure',
    projected_confirmed_partnerships: projectedDeals,
    projected_confirmed_value_inr: projectedValue,
    projected_cash_type_value_inr: projectedCashType,
    goal_confirmed_partnerships: s.target ? s.target.confirmed_partnerships_goal : null,
    projected_gap_to_goal: s.target ? s.target.confirmed_partnerships_goal - projectedDeals : null,
    cash_received_inr: s.cash.has_records ? s.cash.received_inr : null,
    cash_received_note: s.cash.has_records ? 'APP: from the collections ledger.' : 'UNKNOWN, not zero: no receipts are logged and the source dataset has none.',
    cash_collectible_before_event_inr: collectible + futureCash,
    cash_basis: 'ASSUMPTION: payment terms are not in the source data. Uses advance_share, payment_lag_days and slippage.',
    pipeline_detail: detail.sort((a, b) => b.win_probability * b.proposed_value_inr - a.win_probability * a.proposed_value_inr),
  };
}

// ---------- data quality ----------

export function dataQuality(tables, dq = {}) {
  const brandIds = new Set((tables.brands || []).map((b) => b.brand_id));
  const contactIds = new Set((tables.contacts || []).map((c) => c.contact_id));
  const campaignIds = new Set((tables.sponsor_campaigns || []).map((c) => c.sponsor_campaign_id));
  const oppIds = new Set((tables.opportunities || []).map((o) => o.opportunity_id));
  const ev = eventInfo(tables);
  const lo = ev.history_start ? ts(ev.history_start) : -Infinity;
  const hi = ev.history_end ? cutoffMs(ev.history_end) : Infinity;
  const outside = (rows, key) => (rows || []).filter((r) => { const t = ts(r[key]); return t != null && (t < lo || t > hi); }).length;
  const bad = (rows, key) => (rows || []).filter((r) => r[key] != null && r[key] !== '' && ts(r[key]) == null).length;
  const withHistory = new Set((tables.opportunity_history || []).map((h) => h.opportunity_id));
  const checks = [
    { check: 'Interactions pointing to an unknown brand', count: (tables.sponsor_interactions || []).filter((i) => !brandIds.has(i.brand_id)).length },
    { check: 'Interactions pointing to an unknown contact', count: (tables.sponsor_interactions || []).filter((i) => !contactIds.has(i.contact_id)).length },
    { check: 'Interactions pointing to an unknown campaign', count: (tables.sponsor_interactions || []).filter((i) => !campaignIds.has(i.sponsor_campaign_id)).length },
    { check: 'Opportunity history rows with no opportunity record', count: (tables.opportunity_history || []).filter((h) => !oppIds.has(h.opportunity_id)).length },
    { check: 'Opportunities with no stage history', count: (tables.opportunities || []).filter((o) => !withHistory.has(o.opportunity_id)).length },
    { check: 'Qualification rows pointing to an unknown brand', count: (tables.brand_qualification_history || []).filter((q) => !brandIds.has(q.brand_id)).length },
    { check: 'Timestamps that cannot be read', count: bad(tables.sponsor_interactions, 'occurred_at') + bad(tables.brand_qualification_history, 'effective_at') + bad(tables.opportunity_history, 'effective_at') },
    { check: 'Records dated outside the season window', count: outside(tables.sponsor_interactions, 'occurred_at') + outside(tables.brand_qualification_history, 'effective_at') + outside(tables.opportunity_history, 'effective_at') },
    { check: 'Confirmed value recorded on a stage that is not partner_confirmed', count: (tables.opportunity_history || []).filter((h) => h.stage !== 'partner_confirmed' && Number(h.confirmed_value_inr) > 0).length },
  ];
  const tablesReport = Object.entries(dq || {}).map(([table, r]) => ({ table, ...r }));
  return { tables: tablesReport, checks, total_duplicates_removed: tablesReport.reduce((a, r) => a + (r.duplicate_rows_removed || 0), 0) };
}

// ---------- formatting shared by UI and AI ----------

export function inr(n, { compact = true } = {}) {
  if (n == null || Number.isNaN(n)) return '—';
  const v = Number(n);
  if (compact && Math.abs(v) >= 100000) return `₹${(v / 100000).toFixed(Math.abs(v) >= 10000000 ? 1 : 2).replace(/\.?0+$/, '')}L`;
  return `₹${Math.round(v).toLocaleString('en-IN')}`;
}
export function pct(x, digits = 0) {
  if (x == null || Number.isNaN(x)) return '—';
  return `${(x * 100).toFixed(digits)}%`;
}

// ---------- bets: one leading indicator each, judged against scale / stop thresholds ----------

export function betKpi(bet, snap, horizon) {
  const k = bet.kpi || {};
  let value = null; let n = 0; let note = '';
  if (k.key === 'collection_ratio') {
    n = snap.value.confirmed_cash_type_count;
    if (!snap.cash.has_records) note = 'No receipts logged yet. Add them under Pipeline, Collections.';
    else value = snap.value.confirmed_cash_type_inr > 0 ? snap.cash.received_inr / snap.value.confirmed_cash_type_inr : null;
  } else if (k.key === 'pipeline_freshness') {
    const open = snap.rows.opportunities.filter((o) => o.is_open);
    n = open.length;
    value = n ? open.filter((o) => (o.idle_days ?? 0) <= snap.rules.stall_days).length / n : null;
  } else if (k.key === 'warm_touches_per_week') {
    const from = horizon - 14 * DAY;
    const roots = snap.rows.attempts;
    const first = roots.length ? Math.min(...roots.map((a) => a._t)) : null;
    n = first == null ? 0 : Math.min(14, Math.floor((horizon - first) / DAY));
    value = roots.filter((a) => a._t > from && a._t <= horizon && (a.root_event === 'introduction_received' || a.root_event === 'web_inbound')).length / 2;
  } else if (k.key === 'manual') {
    const r = (bet.results || []).slice().sort((a, b) => String(a.date).localeCompare(String(b.date))).pop();
    if (r) { value = Number(r.value); n = Number(r.n) || 0; note = r.note || ''; } else note = 'No result logged yet. This idea has no data until its pilot runs.';
  }
  let v;
  if (value == null || n < (k.min_n || 0)) v = 'insufficient';
  else if (value >= k.scale_at) v = 'scale';
  else if (value < k.stop_below) v = 'stop';
  else v = 'change';
  const action = v === 'scale' ? bet.on_scale : v === 'stop' ? bet.on_stop : v === 'change' ? bet.on_change : null;
  return { bet_id: bet.bet_id, kpi_label: k.label, unit: k.unit, value, n, n_label: k.n_label, min_n: k.min_n, scale_at: k.scale_at, stop_below: k.stop_below, verdict: v, action, note };
}

export function betStatuses(app, snap, horizon) {
  return ((app && app.bets) || []).map((b) => ({ ...betKpi(b, snap, horizon), name: b.name, decision: b.decision }));
}
