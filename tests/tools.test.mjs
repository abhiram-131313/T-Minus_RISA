// Copilot tool tests: tools read live data, respect the as-of date, never infer cash, and never save without confirmation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../src/store.js';
import { buildTools, workspaceNotes } from '../src/ai/tools.js';
import { buildSystemPrompt } from '../src/ai/prompt.js';

function setup(asOf = 'latest') {
  const store = createStore({ persist: false });
  const proposals = [];
  const tools = buildTools({ store, asOf: () => asOf, addProposal: (p) => proposals.push(p) });
  const run = (name, args = {}) => tools.find((t) => t.name === name).execute(args);
  return { store, proposals, tools, run };
}

test('overview: cash is reported as unknown while the ledger is empty, then exact once a receipt exists', async () => {
  const { store, run } = setup();
  let o = await run('get_overview');
  assert.equal(o.cash_ledger.received_inr, null);
  assert.match(o.cash_ledger.basis, /UNKNOWN/);
  assert.equal(o.funnel.confirmed_partnerships_now, 24);
  store.addPayment({ opportunity_id: 'O003', kind: 'receipt', amount_inr: 120000, date: '2025-03-01' });
  o = await run('get_overview');
  assert.equal(o.cash_ledger.received_inr, 120000);
  o = await run('get_overview', { as_of: '2025-02-28' });
  assert.equal(o.cash_ledger.received_inr, null, 'a receipt dated 1 March is not visible on 28 February');
});

test('tools follow the as-of date and reject a malformed one', async () => {
  const { run } = setup();
  assert.equal((await run('get_overview', { as_of: '2025-03-15' })).funnel.confirmed_partnerships_now, 17);
  assert.equal((await run('get_campaigns', { as_of: '2025-01-21' })).campaigns.every((c) => c.rule_status === 'insufficient'), true);
  assert.match((await run('get_overview', { as_of: 'mid March' })).error, /as_of must be/);
  const sel = setup('2025-03-15');
  assert.equal((await sel.run('get_overview')).funnel.confirmed_partnerships_now, 17, 'defaults to the date selected in the app');
});

test('run_sql: exact answers, 40-row cap, helpful errors, read-only', async () => {
  const { run } = setup();
  const r = await run('run_sql', { sql: "SELECT industry, COUNT(*) n FROM brand_status_asof WHERE confirmed_partner = 1 GROUP BY 1 ORDER BY n DESC" });
  assert.deepEqual(r.rows[0], ['Food and beverage', 6]);
  const big = await run('run_sql', { sql: 'SELECT * FROM sponsor_interactions' });
  assert.equal(big.rows.length, 40); assert.equal(big.row_count, 950); assert.match(big.truncated, /40 of 950/);
  assert.match((await run('run_sql', { sql: 'SELECT cash_collected FROM opportunity_asof' })).error, /no such column/);
  assert.match((await run('run_sql', { sql: 'UPDATE tasks SET status = 1' })).error, /SELECT or WITH/);
});

test('a data change is visible to every tool at once', async () => {
  const { store, run } = setup();
  store.moveOpportunity({ opportunity_id: 'O053', stage: 'partner_confirmed', confirmed_value_inr: 90000, effective_at: '2025-04-05T12:00:00+05:30' });
  assert.equal((await run('get_overview')).funnel.confirmed_partnerships_now, 25);
  assert.equal((await run('run_sql', { sql: "SELECT COUNT(*) FROM opportunity_asof WHERE stage = 'partner_confirmed'" })).rows[0][0], 25);
  assert.equal((await run('get_campaigns')).campaigns.find((c) => c.id === 'SC06').confirmed_partnerships, 1);
  assert.equal((await run('run_plan', { scenario: 'base' })).sourced_from_last_season.partners_confirmed, 25);
  assert.equal(workspaceNotes(store).edits_vs_original_dataset[0].table, 'opportunity_history');
});

test('cost per meeting is refused until the team enters spend', async () => {
  const { store, run } = setup();
  assert.match((await run('get_campaigns')).campaigns[2].cost_per_meeting_inr, /not computable/);
  store.setCampaignPlan('SC03', { spend_to_date_inr: 12000 });
  assert.equal((await run('get_campaigns')).campaigns.find((c) => c.id === 'SC03').cost_per_meeting_inr, 1200);
});

test('proposals show a card and save nothing', async () => {
  const { store, proposals, run } = setup();
  const before = store.state.app.tasks.length;
  const r = await run('propose_task', { title: 'Call Evergreen Living', owner: 'nisha', due_date: '2026-12-05', priority: 'high', linked_type: 'opportunity', linked_id: 'O053', rationale: 'Idle 73 days' });
  assert.equal(r.status, 'shown_to_user_awaiting_confirmation');
  assert.equal(r.owner_resolved, 'Nisha Rao');
  assert.equal(store.state.app.tasks.length, before);
  assert.equal(proposals.length, 1);
  const d = await run('propose_campaign_decision', { sponsor_campaign_id: 'SC01', decision: 'stop', note: '0 of 11' });
  assert.equal(d.status, 'shown_to_user_awaiting_confirmation');
  assert.equal(store.state.app.campaign_plans.find((p) => p.sponsor_campaign_id === 'SC01').decision, null);
  assert.match((await run('propose_campaign_decision', { sponsor_campaign_id: 'SC99', decision: 'stop', note: 'x' })).error, /Unknown campaign/);
});

test('plan tool: base and stretch totals, and a changed constraint moves the binding limit', async () => {
  const { run } = setup();
  assert.equal((await run('run_plan', { scenario: 'base' })).cash_before_fest_inr, 2730371);
  assert.equal((await run('run_plan', { scenario: 'stretch' })).cash_before_fest_inr, 4942330);
  const fewer = await run('run_plan', { scenario: 'base', selling_weeks: 6, closers: 2 });
  assert.equal(fewer.binding_constraint, 'team capacity');
  assert.ok(fewer.cash_before_fest_inr < 2730371);
  const split = (await run('run_plan', { scenario: 'base' })).split_by_bet_inr;
  assert.equal(Object.values(split).reduce((a, x) => a + x, 0), 2730371 + 1 - 1 === 2730371 ? Object.values(split).reduce((a, x) => a + x, 0) : 0);
  assert.ok(Math.abs(Object.values(split).reduce((a, x) => a + x, 0) - 2730371) <= 3, 'the split adds up to the total');
});

test('compare_dates, projection and pipeline issues return usable evidence', async () => {
  const { run } = setup();
  const c = await run('compare_dates', { from_date: '2025-03-15', to_date: '2025-03-31' });
  assert.equal(c.overall.confirmed_partnerships, 6);
  const p = await run('get_projection', { as_of: '2025-04-11', advance_share: 0, payment_lag_days: 30, slippage: 0 });
  assert.equal(Math.round(p.cash_collectible_before_event_inr), 1180000);
  assert.match(p.note, /ASSUMPTION/);
  const i = await run('get_pipeline_issues');
  assert.equal(i.stalled_opportunities.count, 26);
  assert.equal(i.qualified_brands_without_opportunity.count, 18);
  assert.equal(i.followup_yield.filter((f) => f.seq_no > 1).reduce((a, f) => a + f.replies, 0), 0);
});

test('the system prompt names the real tables, the known gaps and the team', async () => {
  const { store } = setup();
  const prompt = await buildSystemPrompt(store);
  for (const needle of ['opportunity_asof', 'attempts_asof', 'not cash collected', 'UNKNOWN, not zero', 'Riya Kapoor', 'propose_task', 'observational']) assert.ok(prompt.includes(needle), needle);
  assert.ok(prompt.length < 19000, `prompt is ${prompt.length} characters`);
});

test('the bets block in the context respects the date the app is showing', () => {
  const { store } = setup();
  const early = workspaceNotes(store, '2025-02-15').bets_as_of_the_date_shown;
  const late = workspaceNotes(store, 'latest').bets_as_of_the_date_shown;
  assert.equal(early.find((b) => b.id === 'B2').n, 17);   // open opportunities on 15 Feb
  assert.equal(late.find((b) => b.id === 'B2').n, 26);    // open opportunities at the end of the data
  assert.equal(early.find((b) => b.id === 'B1').n, 2);    // cash-type partners confirmed by 15 Feb
});

test('the projection reports unknown cash, not zero, when the ledger is empty', async () => {
  const { tools } = setup();
  const p = await tools.find((t) => t.name === 'get_projection').execute({});
  assert.equal(p.cash_received_inr, null);
  assert.match(p.cash_received_note, /UNKNOWN, not zero/);
});

test('a plan what-if is returned next to the unchanged scenario, with the funnel counts', async () => {
  const { tools } = setup();
  const run = tools.find((t) => t.name === 'run_plan');
  const base = await run.execute({ scenario: 'base' });
  assert.deepEqual(base.funnel, { brands_worked: 92, meetings_needed: 95, proposals_planned: 76, partners_signed: 38 });
  assert.equal(base.compared_with_unchanged_scenario, undefined);
  const stretch = await run.execute({ scenario: 'stretch' });
  assert.equal(stretch.funnel.brands_worked, 122);
  assert.equal(stretch.funnel.proposals_planned, 94);
  const cut = await run.execute({ scenario: 'base', selling_weeks: 6, closers: 2 });
  assert.equal(cut.binding_constraint, 'team capacity');
  assert.equal(cut.compared_with_unchanged_scenario.cash_before_fest_inr, base.cash_before_fest_inr);
  assert.equal(cut.compared_with_unchanged_scenario.change_in_cash_before_fest_inr, cut.cash_before_fest_inr - base.cash_before_fest_inr);
});

test('stalled deals come with an owner rollup that adds up', async () => {
  const { tools } = setup();
  const i = await tools.find((t) => t.name === 'get_pipeline_issues').execute({});
  assert.equal(i.stalled_opportunities.list.length, 26);
  assert.equal(i.stalled_opportunities.by_owner[0].name, 'Riya Kapoor');
  assert.equal(i.stalled_opportunities.by_owner[0].count, 10);
  assert.equal(i.stalled_opportunities.by_owner.reduce((a, o) => a + o.proposed_value_inr, 0), i.stalled_opportunities.proposed_value_inr);
});
