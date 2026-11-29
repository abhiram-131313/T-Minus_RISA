// tools.js — what the copilot can do. Every tool reads the live workspace through the same engine
// the dashboard uses. Two tools propose changes; neither saves anything until the user confirms.

import { snapshot, projection, compareDates, horizonMs, stageConversion, dataQuality, betStatuses, istDate, inr } from '../engine.js';
import { runPlan, sensitivity } from '../planner.js';
import { runSql, describeTables } from '../sqlLayer.js';

const round = (x, d = 3) => (x == null || Number.isNaN(x) ? null : Math.round(x * 10 ** d) / 10 ** d);

function rollup(rows, keyOf) {
  const m = new Map();
  for (const o of rows) { const k = keyOf(o); const e = m.get(k) || { name: k, count: 0, proposed_value_inr: 0 }; e.count += 1; e.proposed_value_inr += Number(o.proposed_value_inr) || 0; m.set(k, e); }
  return [...m.values()].sort((a, b) => b.count - a.count || b.proposed_value_inr - a.proposed_value_inr);
}

function resolveAsOf(arg, ctx) {
  const v = arg == null || arg === '' ? ctx.asOf() : String(arg).trim().toLowerCase();
  if (v === 'latest' || v === 'now' || v === 'today' || v === 'current') return { asOf: 'latest' };
  if (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00+05:30`))) return { asOf: v };
  return { error: `as_of must be "latest" or a date like 2025-03-15. Got "${arg}".` };
}

export function overviewPayload(state, asOf) {
  const s = snapshot(state.tables, state.app, asOf, { withRows: true });
  const p = projection(state.tables, state.app, asOf, s);
  const b = stageConversion(s);
  return {
    as_of: s.as_of_label,
    days_to_event: s.days_to_event,
    event: { name: s.event.name, starts_at: s.event.starts_at, season_window: `${s.event.history_start} to ${s.event.history_end}` },
    target_in_force: s.target ? { version: s.target.version, qualified_brands: `${s.target.qualified_brands_actual} of ${s.target.qualified_brands_goal}`, confirmed_partnerships: `${s.target.confirmed_partnerships_actual} of ${s.target.confirmed_partnerships_goal}`, confirmed_gap: s.target.confirmed_gap, qualified_gap: s.target.qualified_gap } : null,
    funnel: s.funnel,
    activity: s.counts,
    brands_by_qualification: s.qualification,
    opportunities_by_stage: s.opportunities_by_stage,
    reported_value_inr: { confirmed_total: s.value.confirmed_value_inr, confirmed_cash_type: s.value.confirmed_cash_type_inr, confirmed_in_kind: s.value.confirmed_in_kind_inr, cash_type_partners: s.value.confirmed_cash_type_count, in_kind_partners: s.value.confirmed_in_kind_count, average_confirmed: round(s.value.average_confirmed_inr, 0), open_pipeline_proposed: s.value.open_pipeline_inr, open_pipeline_by_stage: s.value.open_pipeline_by_stage_inr, basis: 'SOURCE. Reported partnership value, not cash received.' },
    cash_ledger: { received_inr: s.cash.has_records ? s.cash.received_inr : null, invoiced_inr: s.cash.has_records ? s.cash.invoiced_inr : null, outstanding_inr: s.cash.has_records ? s.cash.outstanding_inr : null, receipts_logged: s.cash.receipts, basis: s.cash.has_records ? 'APP. Typed in by the team; not in the source dataset.' : 'No receipts logged. Cash collected is UNKNOWN (not zero): the source dataset has no bank receipts.' },
    diagnostics: { stalled_open_opportunities: s.diagnostics.stalled_opportunities.length, stalled_value_inr: s.diagnostics.stalled_value_inr, stall_threshold_days: s.rules.stall_days, qualified_brands_without_opportunity: s.diagnostics.unworked_qualified_brands.length, open_opportunities_on_unqualified_brands: s.diagnostics.open_opportunities_on_unqualified_brands.length, contacts_never_touched: s.diagnostics.contacts_never_touched, followup_attempts: s.diagnostics.followup_attempts, replies_to_followups: s.diagnostics.followup_replies },
    weakest_step: b.biggest_drop ? { step: b.biggest_drop.label, kept_from_previous_step: round(b.biggest_drop.from_previous), lost: b.biggest_drop.drop } : null,
    projection_if_nothing_changes: { basis: 'ASSUMPTION-based', projected_confirmed_partnerships: round(p.projected_confirmed_partnerships, 1), goal: p.goal_confirmed_partnerships, selling_days_left: p.selling_days_left, from_open_pipeline: round(p.expected_from_open_pipeline, 1), from_new_opportunities: round(p.expected_from_new_opportunities, 1) },
  };
}

export function campaignsPayload(state, asOf) {
  const s = snapshot(state.tables, state.app, asOf);
  return {
    as_of: s.as_of_label,
    attribution_note: 'Activity is counted by the campaign on each interaction; qualified brands by the source campaign on the brand\'s latest qualification; opportunities, confirmed partnerships and value by the opportunity\'s originating campaign. All observational, not causal.',
    rule_thresholds: s.rules,
    campaigns: s.campaigns.map((c) => ({
      id: c.sponsor_campaign_id, name: c.campaign_name, channel: c.channel, owner: c.owner_name,
      attempts: c.attempts, first_approaches: c.first_attempts, followups: c.followup_attempts,
      replies: c.replies, replies_to_followups: c.replies_on_followup, positive_replies: c.positive_replies, neutral_replies: c.neutral_replies, not_interested: c.not_interested, opt_outs: c.opt_outs,
      positive_rate_per_first_approach: round(c.positive_rate_first), brands_touched: c.brands_touched, brands_with_meeting: c.brands_meeting_held, meeting_rate_per_brand: round(c.meeting_rate),
      qualified_brands: c.qualified_brands, qualified_without_opportunity: c.qualified_without_opportunity,
      opportunities: c.opportunities, reached_proposal: c.opps_reached_proposal, open: c.opps_open, open_stalled: c.opps_open_stalled, lost: c.opps_lost, withdrawn: c.opps_withdrawn,
      confirmed_partnerships: c.confirmed_partnerships, confirmed_value_inr: c.confirmed_value_inr, open_pipeline_inr: c.open_pipeline_inr,
      mature_opportunities: c.mature_opps, mature_win_rate: round(c.mature_win_rate),
      rule_status: c.rule_status, rule_basis: c.rule_basis,
      team_decision: c.status_decision, run_state: c.run_state,
      budget_planned_inr: c.budget_planned_inr, spend_to_date_inr: c.spend_to_date_inr,
      meetings_held: c.meetings_held,
      cost_per_meeting_inr: c.cost_per_meeting_inr == null ? (c.spend_to_date_inr == null ? 'not computable: no spend entered' : 'not computable: no meetings held') : round(c.cost_per_meeting_inr, 0),
      cost_per_confirmed_inr: c.cost_per_confirmed_inr == null ? (c.spend_to_date_inr == null ? 'not computable: no spend entered' : 'not computable: no confirmed partnerships') : round(c.cost_per_confirmed_inr, 0),
    })),
  };
}

export function buildTools(ctx) {
  const st = () => ctx.store.state;
  const ver = () => ctx.store.version;
  const team = () => st().ref.team || [];
  const findOwner = (v) => {
    if (!v) return null;
    const s = String(v).trim().toLowerCase();
    return team().find((t) => t.owner_id.toLowerCase() === s) || team().find((t) => t.owner_name.toLowerCase() === s) || team().find((t) => t.owner_name.toLowerCase().split(' ')[0] === s) || null;
  };
  const asOfParam = { type: 'string', description: 'Snapshot date as YYYY-MM-DD (end of that day, India time) or "latest". Omit to use the date selected in the app.' };

  return [
    {
      name: 'get_overview',
      description: 'Headline state of the sponsorship pipeline as of a date: targets vs actuals, funnel counts, brands by qualification, opportunities by stage, reported value, cash ledger, diagnostics and a projection. Use for "where are we" questions on a date other than the snapshot already provided.',
      parameters: { type: 'object', properties: { as_of: asOfParam } },
      execute: async (a) => { const r = resolveAsOf(a.as_of, ctx); return r.error ? r : overviewPayload(st(), r.asOf); },
      summarize: (a, out) => `Overview as of ${out.as_of || a.as_of}`,
    },
    {
      name: 'get_campaigns',
      description: 'Per-campaign performance as of a date: approaches, replies, meetings, qualified brands, opportunities, confirmed partnerships, value, win rate on mature opportunities, and the scale/change/stop rule status with its basis.',
      parameters: { type: 'object', properties: { as_of: asOfParam } },
      execute: async (a) => { const r = resolveAsOf(a.as_of, ctx); return r.error ? r : campaignsPayload(st(), r.asOf); },
      summarize: (a, out) => `Campaign metrics as of ${out.as_of || a.as_of}`,
    },
    {
      name: 'get_pipeline_issues',
      description: 'Lists that need action as of a date: open opportunities idle beyond the stall threshold, qualified brands with no opportunity, open opportunities on brands that are not qualified, and follow-up yield by attempt number.',
      parameters: { type: 'object', properties: { as_of: asOfParam } },
      execute: async (a) => {
        const r = resolveAsOf(a.as_of, ctx); if (r.error) return r;
        const s = snapshot(st().tables, st().app, r.asOf);
        const d = s.diagnostics;
        return {
          as_of: s.as_of_label, stall_threshold_days: s.rules.stall_days,
          stalled_opportunities: { definition: `open opportunities with no stage change for more than ${s.rules.stall_days} days`, count: d.stalled_opportunities.length, proposed_value_inr: d.stalled_value_inr,
            by_owner: rollup(d.stalled_opportunities, (o) => o.owner_name || 'unassigned'), by_source_campaign: rollup(d.stalled_opportunities, (o) => o.originating_campaign_name || 'unknown'),
            sorted_by: 'proposed value, largest first',
            list: d.stalled_opportunities.slice().sort((x, y) => y.proposed_value_inr - x.proposed_value_inr).slice(0, 40).map((o) => ({ opportunity_id: o.opportunity_id, brand: o.brand_name, stage: o.stage, idle_days: o.idle_days, proposed_value_inr: o.proposed_value_inr, owner: o.owner_name, source_campaign: o.originating_campaign_name })) },
          qualified_brands_without_opportunity: { count: d.unworked_qualified_brands.length, list: d.unworked_qualified_brands.slice(0, 25).map((b) => ({ brand_id: b.brand_id, brand: b.brand_name, industry: b.industry, days_since_qualified: b.days_in_status, source_campaign: b.qualification_source_campaign_name, owner: b.owner_name })) },
          open_opportunities_on_unqualified_brands: d.open_opportunities_on_unqualified_brands.map((o) => ({ opportunity_id: o.opportunity_id, brand: o.brand_name, stage: o.stage, idle_days: o.idle_days })),
          followup_yield: s.followups,
        };
      },
      summarize: (a, out) => `Pipeline issues as of ${out.as_of || a.as_of}`,
    },
    {
      name: 'run_sql',
      description: 'Run one read-only SQLite query (SELECT or WITH) over the workspace for any question the other tools do not answer: segments, rankings, lists, time lags, custom ratios. Tables ending in _asof are already filtered to the as_of date and hold the latest version per brand or opportunity. Returns up to 40 rows.',
      parameters: { type: 'object', properties: { sql: { type: 'string', description: 'A single SELECT or WITH statement.' }, as_of: asOfParam, purpose: { type: 'string', description: 'One short phrase saying what this query measures.' } }, required: ['sql'] },
      execute: async (a) => {
        const r = resolveAsOf(a.as_of, ctx); if (r.error) return r;
        const res = await runSql(st(), ver(), a.sql, r.asOf, 200);
        if (res.error) return { error: res.error, hint: 'Check table and column names with describe_data, then retry.' };
        return { as_of: res.as_of, columns: res.columns, rows: res.rows.slice(0, 40), row_count: res.row_count, truncated: res.row_count > 40 ? `Showing 40 of ${res.row_count} rows. Aggregate or add LIMIT/ORDER BY to see what you need.` : false };
      },
      summarize: (a, out) => (out.error ? `Query failed: ${out.error}` : `${a.purpose || 'Query'}: ${out.row_count} row${out.row_count === 1 ? '' : 's'} as of ${out.as_of}`),
    },
    {
      name: 'describe_data',
      description: 'Without a table: list every table with its grain, notes and columns. With a table: column meanings from the dataset field guide, distinct counts and the values of low-cardinality columns.',
      parameters: { type: 'object', properties: { table: { type: 'string', description: 'Table name, or omit to list all tables.' } } },
      execute: async (a) => describeTables(st(), ver(), ctx.asOf(), a.table || null),
      summarize: (a) => (a.table ? `Columns of ${a.table}` : 'Table list'),
    },
    {
      name: 'compare_dates',
      description: 'What changed between two dates: deltas in qualified brands, confirmed partnerships, value, pipeline and activity, split by campaign, plus every opportunity that changed stage. Use for "what is driving the change" or "what happened since" questions.',
      parameters: { type: 'object', properties: { from_date: { type: 'string', description: 'YYYY-MM-DD' }, to_date: { type: 'string', description: 'YYYY-MM-DD or "latest"' } }, required: ['from_date', 'to_date'] },
      execute: async (a) => {
        const f = resolveAsOf(a.from_date, ctx); const t = resolveAsOf(a.to_date, ctx);
        if (f.error) return f; if (t.error) return t;
        const c = compareDates(st().tables, st().app, f.asOf, t.asOf);
        return { ...c, opportunity_moves: c.opportunity_moves.slice(0, 40), by_campaign: c.by_campaign };
      },
      summarize: (a) => `Changes from ${a.from_date} to ${a.to_date}`,
    },
    {
      name: 'get_projection',
      description: 'Projection for the season in the data: expected confirmed partnerships by the fest from the open pipeline and the recent rate of new opportunities, and cash collectible before the fest under stated payment terms. Everything here rests on assumptions; pass overrides to test a what-if.',
      parameters: { type: 'object', properties: { as_of: asOfParam, advance_share: { type: 'number', description: 'Share of cash-type value paid on signing, 0 to 1.' }, payment_lag_days: { type: 'number', description: 'Days after confirmation that everyone else pays.' }, slippage: { type: 'number' }, signing_cutoff_days: { type: 'number', description: 'Deals must sign this many days before the fest.' }, stale_multiplier: { type: 'number' } } },
      execute: async (a) => {
        const r = resolveAsOf(a.as_of, ctx); if (r.error) return r;
        const over = {}; for (const k of ['advance_share', 'payment_lag_days', 'slippage', 'signing_cutoff_days', 'stale_multiplier']) if (typeof a[k] === 'number') over[k] = a[k];
        const p = projection(st().tables, { ...st().app, assumptions: { ...st().app.assumptions, ...over } }, r.asOf);
        return { ...p, pipeline_detail: p.pipeline_detail.slice(0, 12), overrides_applied: over, note: 'ASSUMPTION-based. Not a fact from the dataset.' };
      },
      summarize: (a, out) => `Projection as of ${out.as_of || a.as_of}`,
    },
    {
      name: 'run_plan',
      description: 'The next-edition target model (cash in the bank before the fest). scenario "base" or "stretch"; pass overrides to test changed constraints such as fewer selling weeks, a smaller team, a lower renewal rate or different payment terms. Returns lanes, the binding constraint, cash before the fest and its additive split across the five bets. Inputs marked assumption are the team\'s choices, not data.',
      parameters: { type: 'object', properties: {
        scenario: { type: 'string', enum: ['base', 'stretch'] },
        renew_rate: { type: 'number' }, rescue_rate: { type: 'number' }, new_warm_brands: { type: 'number' }, price_uplift: { type: 'number' },
        inventory_cap: { type: 'number' }, closers: { type: 'number' }, meetings_per_closer_week: { type: 'number' }, selling_weeks: { type: 'number' },
        advance_share: { type: 'number' }, payment_lag_days: { type: 'number' }, signing_shift_days: { type: 'number' },
        self_serve_units: { type: 'number' }, self_serve_price_inr: { type: 'number' },
        include_sensitivity: { type: 'boolean', description: 'Also return which inputs move the result most.' } } },
      execute: async (a) => {
        const scenario = a.scenario === 'stretch' ? 'stretch' : 'base';
        const over = {}; for (const k of ['renew_rate', 'rescue_rate', 'new_warm_brands', 'price_uplift', 'inventory_cap', 'closers', 'meetings_per_closer_week', 'selling_weeks', 'advance_share', 'payment_lag_days', 'signing_shift_days', 'self_serve_units', 'self_serve_price_inr']) if (typeof a[k] === 'number') over[k] = a[k];
        const app = { ...st().app, ref: st().ref };
        const p = runPlan(st().tables, app, scenario, over);
        const { signing_curve, ...baseline } = p.baseline;
        const out = {
          scenario, overrides_applied: over, inputs: p.inputs,
          sourced_from_last_season: baseline,
          lanes: p.lanes.map((l) => ({ lane: l.label, accounts: l.accounts, accounts_basis: l.accounts_basis, conversion: round(l.rate), conversion_basis: l.rate_basis, partners: round(l.partners, 1), cash_type_value_inr: Math.round(l.cash_type_value_inr) })),
          partners_demand: round(p.partners_demand, 1), partners_signed: round(p.partners_signed, 1), binding_constraint: p.binding_constraint,
          average_deal_inr: Math.round(p.average_deal_inr), reported_value_inr: Math.round(p.reported_value_inr), cash_type_value_inr: Math.round(p.cash_type_value_inr),
          collection_rate_before_fest: round(p.collection_rate), collection_rate_without_advance_terms: round(p.baseline_collection_rate),
          cash_before_fest_inr: Math.round(p.cash_before_fest_inr), cash_before_fest_text: inr(p.cash_before_fest_inr),
          split_by_bet_inr: Object.fromEntries(Object.entries(p.decomposition).map(([k, v]) => [k, Math.round(v)])),
          funnel: { brands_worked: Math.round(p.brands_worked), meetings_needed: Math.round(p.meetings_needed), proposals_planned: Math.round(p.proposals_planned), partners_signed: round(p.partners_signed, 1) },
          meetings_needed: Math.round(p.meetings_needed), meeting_capacity: p.meeting_capacity,
          how_it_adds_up: 'reported value = partners signed (unrounded) x average deal. cash before the fest = reported value x cash-type share x collection rate + prepaid self-serve packages. Self-serve cash is NOT inside reported value.',
          reported_value_per_visitor_inr: p.reported_value_per_visitor_inr == null ? null : Math.round(p.reported_value_per_visitor_inr),
          note: 'PLAN. Lane conversions marked "assumption" and all payment-term inputs are the team\'s assumptions.',
        };
        if (Object.keys(over).length) {
          const u = runPlan(st().tables, app, scenario);
          out.compared_with_unchanged_scenario = { partners_signed: round(u.partners_signed, 1), binding_constraint: u.binding_constraint, reported_value_inr: Math.round(u.reported_value_inr), cash_before_fest_inr: Math.round(u.cash_before_fest_inr), change_in_cash_before_fest_inr: Math.round(p.cash_before_fest_inr - u.cash_before_fest_inr), change_in_partners_signed: round(p.partners_signed - u.partners_signed, 1) };
        }
        if (a.include_sensitivity) out.sensitivity_plus_minus_20pct = sensitivity(st().tables, app, scenario).map((x) => ({ input: x.input, value: x.value, swing_inr: Math.round(x.swing_inr) }));
        return out;
      },
      summarize: (a, out) => `Plan (${out.scenario}): ${out.cash_before_fest_text} before the fest`,
    },
    {
      name: 'propose_task',
      description: 'Propose one task for the team\'s board. This only shows a card to the user; the task is saved only if they press Confirm. Call once per task, at most 5 in a reply.',
      parameters: { type: 'object', properties: {
        title: { type: 'string', description: 'Starts with a verb and names the object, e.g. "Call Evergreen Living about the stalled negotiation".' },
        description: { type: 'string' },
        owner: { type: 'string', description: 'Team member name or id (T01 to T06).' },
        due_date: { type: 'string', description: 'YYYY-MM-DD, in real calendar time from today.' },
        priority: { type: 'string', enum: ['high', 'medium', 'low'] },
        linked_type: { type: 'string', enum: ['campaign', 'opportunity', 'brand', 'bet'] },
        linked_id: { type: 'string', description: 'e.g. SC01, O053, A052 or B2.' },
        rationale: { type: 'string', description: 'The data point that justifies this task, with its number.' } }, required: ['title', 'rationale'] },
      execute: async (a) => {
        const owner = findOwner(a.owner);
        const due = /^\d{4}-\d{2}-\d{2}$/.test(String(a.due_date || '')) ? a.due_date : istDate(Date.now() + 7 * 86400000);
        const proposal = { proposal_id: `PR-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, type: 'task', status: 'pending',
          task: { title: String(a.title || '').slice(0, 160), description: a.description || '', owner_id: owner ? owner.owner_id : null, due_date: due, priority: ['high', 'medium', 'low'].includes(a.priority) ? a.priority : 'medium', linked_type: a.linked_type || null, linked_id: a.linked_id || null, rationale: a.rationale || '' } };
        ctx.addProposal(proposal);
        return { status: 'shown_to_user_awaiting_confirmation', proposal_id: proposal.proposal_id, owner_resolved: owner ? owner.owner_name : 'unassigned (owner not recognised)', due_date: due, note: 'NOT saved yet. Tell the user the card is waiting for their confirmation.' };
      },
      summarize: (a) => `Proposed task: ${a.title}`,
    },
    {
      name: 'propose_campaign_decision',
      description: 'Propose recording a team decision on a campaign (scale, change, stop or hold) with a note. Shows a card; saved only on user confirmation.',
      parameters: { type: 'object', properties: { sponsor_campaign_id: { type: 'string' }, decision: { type: 'string', enum: ['scale', 'change', 'stop', 'hold'] }, note: { type: 'string', description: 'The evidence for the decision, with numbers.' } }, required: ['sponsor_campaign_id', 'decision', 'note'] },
      execute: async (a) => {
        const c = (st().tables.sponsor_campaigns || []).find((x) => x.sponsor_campaign_id === a.sponsor_campaign_id || x.campaign_name.toLowerCase() === String(a.sponsor_campaign_id).toLowerCase());
        if (!c) return { error: `Unknown campaign "${a.sponsor_campaign_id}". Use an id such as SC01.` };
        const proposal = { proposal_id: `PR-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, type: 'decision', status: 'pending', decision: { sponsor_campaign_id: c.sponsor_campaign_id, campaign_name: c.campaign_name, decision: a.decision, note: a.note || '' } };
        ctx.addProposal(proposal);
        return { status: 'shown_to_user_awaiting_confirmation', proposal_id: proposal.proposal_id, note: 'NOT saved yet.' };
      },
      summarize: (a) => `Proposed decision: ${a.decision} ${a.sponsor_campaign_id}`,
    },
  ];
}

/** Extra context the model gets with every question: workspace state that is not in the source data. */
export function workspaceNotes(store, asOf = 'latest') {
  const s = store.state;
  const diff = store.diffFromOriginal();
  const snap = snapshot(s.tables, s.app, asOf, { withRows: true });
  const tasks = s.app.tasks || [];
  const today = istDate(Date.now());
  const dq = dataQuality(s.tables, s.dq);
  const open = tasks.filter((t) => t.status !== 'done');
  const ownerName = (id) => ((s.ref.team || []).find((t) => t.owner_id === id) || {}).owner_name || 'unassigned';
  return {
    clocks: {
      season_in_the_data: `${snap.event.history_start} to ${snap.event.history_end}; the fest started ${String(snap.event.starts_at).slice(0, 10)}`,
      date_the_app_is_showing: snap.as_of_label,
      today_real_date: today,
      how_to_use: 'Questions about "now", "so far" or "right now" mean the date the app is showing. today_real_date is only for task due dates. If the season in the data is over, tasks are next actions for the team as it prepares the next edition; say so.',
    },
    today_real_date: today,
    source_file: s.ref.source_file,
    edits_vs_original_dataset: diff.length ? diff : 'none: source tables match the original dataset',
    duplicates_removed_at_load: dq.tables.filter((t) => t.duplicate_rows_removed).map((t) => `${t.table}: ${t.duplicate_rows_removed} (${(t.duplicate_ids || []).join(', ')})`),
    tasks: { open: open.length, overdue: open.filter((t) => t.due_date && t.due_date < today).length, done: tasks.filter((t) => t.status === 'done').length,
      open_list: open.slice(0, 20).map((t) => ({ title: t.title, owner: ownerName(t.owner_id), due: t.due_date, linked: t.linked_id || null })) },
    bets_as_of_the_date_shown: betStatuses(s.app, snap, horizonMs(s.tables, asOf)).map((b) => ({ id: b.bet_id, name: b.name, decision: b.decision, kpi: b.kpi_label, value: round(b.value), n: b.n, verdict: b.verdict })),
    team: s.ref.team,
  };
}
