// Engine tests: the JS engine must reproduce an independent pandas implementation
// (scripts/reference.py -> tests/reference.json) on 17 as-of dates, plus hand-checked edge cases.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanTables, snapshot, timeline, compareDates, projection, dedupe, latestVersions, cutoffMs, ts, istDate, stageConversion, dataQuality } from '../src/engine.js';

const seed = JSON.parse(readFileSync(new URL('../data/seed.json', import.meta.url)));
const ref = JSON.parse(readFileSync(new URL('./reference.json', import.meta.url)));
const { tables, dq } = cleanTables(seed.tables);

test('import retries are removed and reported', () => {
  assert.equal(dq.sponsor_interactions.raw_rows, 953);
  assert.equal(dq.sponsor_interactions.unique_rows, 950);
  assert.deepEqual(dq.sponsor_interactions.duplicate_ids.sort(), ['SI00001', 'SI00019', 'SI00110']);
  assert.equal(dq.brand_qualification_history.unique_rows, 433);
  assert.deepEqual(dq.brand_qualification_history.duplicate_ids, ['BQ0003']);
  assert.equal(dq.opportunity_history.unique_rows, 228);
  assert.deepEqual(dq.opportunity_history.duplicate_ids.sort(), ['OH00001', 'OH00015']);
  assert.equal(dq.sponsor_interactions.conflicting_ids.length, 0);
});

test('a repeated ID with a different payload is flagged as a conflict, first row kept', () => {
  const { rows, report } = dedupe([{ id: 'X1', v: 1 }, { id: 'X1', v: 2 }, { id: 'X2', v: 3 }], 'id');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].v, 1);
  assert.deepEqual(report.conflicting_ids, ['X1']);
});

test('a selected date means end of day IST', () => {
  assert.equal(cutoffMs('2025-03-15'), Date.parse('2025-03-15T23:59:59.999+05:30'));
  assert.equal(istDate(ts('2025-03-15T23:30:00+05:30')), '2025-03-15');
  assert.equal(istDate(Date.parse('2025-03-15T19:00:00Z')), '2025-03-16'); // 00:30 IST next day
});

for (const [date, r] of Object.entries(ref)) {
  test(`snapshot matches the pandas reference as of ${date}`, () => {
    const s = snapshot(tables, {}, date);
    for (const [k, v] of Object.entries(r.counts)) assert.equal(s.counts[k], v, `counts.${k}`);
    for (const [k, v] of Object.entries(r.funnel)) assert.equal(s.funnel[k], v, `funnel.${k}`);
    for (const st of ['unreviewed', 'engaged', 'qualified', 'unqualified', 'dormant']) assert.equal(s.qualification[st], r.qualification[st] || 0, `qualification.${st}`);
    for (const st of ['prospecting', 'contacted', 'proposal_sent', 'negotiating', 'partner_confirmed', 'lost', 'withdrawn']) assert.equal(s.opportunities_by_stage[st], r.opportunities_by_stage[st] || 0, `stage.${st}`);
    for (const [k, v] of Object.entries(r.value)) assert.equal(s.value[k], v, `value.${k}`);
    if (r.target) {
      assert.equal(s.target.qualified_brands_goal, r.target.qualified_brands_goal);
      assert.equal(s.target.confirmed_partnerships_goal, r.target.confirmed_partnerships_goal);
      assert.equal(s.target.version, r.target.version);
    } else assert.equal(s.target, null);
    assert.equal(s.diagnostics.stalled_opportunities.length, r.diagnostics.stalled_opportunities, 'stalled');
    assert.equal(s.diagnostics.stalled_value_inr, r.diagnostics.stalled_value_inr, 'stalled value');
    assert.equal(s.diagnostics.unworked_qualified_brands.length, r.diagnostics.unworked_qualified_brands, 'unworked');
    assert.equal(s.diagnostics.followup_replies, r.diagnostics.followup_replies, 'follow-up replies');
    for (const [cid, c] of Object.entries(r.campaigns)) {
      const m = s.campaigns.find((x) => x.sponsor_campaign_id === cid);
      assert.ok(m, `campaign ${cid} present`);
      for (const [k, v] of Object.entries(c)) assert.equal(m[k], v, `${cid}.${k}`);
    }
  });
}

test('later outcomes do not leak into earlier snapshots (Cobalt Learning: confirmed 25 Feb, withdrawn 20 Mar)', () => {
  const stageOn = (d) => snapshot(tables, {}, d, { withRows: true }).rows.opportunities.find((o) => o.opportunity_id === 'O006');
  assert.equal(stageOn('2025-02-24').stage, 'negotiating');
  assert.equal(stageOn('2025-02-25').stage, 'partner_confirmed');
  assert.equal(stageOn('2025-03-19').stage, 'partner_confirmed');
  assert.equal(stageOn('2025-03-20').stage, 'withdrawn');
  assert.equal(stageOn('2025-03-20').confirmed_value_inr, 0);
  assert.equal(stageOn('2025-03-20').ever_confirmed, true);
});

test('targets switch to the revised plan on 15 March', () => {
  assert.equal(snapshot(tables, {}, '2025-03-14').target.confirmed_partnerships_goal, 20);
  assert.equal(snapshot(tables, {}, '2025-03-15').target.confirmed_partnerships_goal, 28);
});

test('timeline agrees with snapshots day by day', () => {
  const tl = timeline(tables, {});
  assert.equal(tl[0].date, '2025-01-15');
  assert.equal(tl[tl.length - 1].date, '2025-04-20');
  for (const d of ['2025-01-31', '2025-02-25', '2025-03-15', '2025-03-20', '2025-04-11', '2025-04-20']) {
    const row = tl.find((x) => x.date === d);
    const s = snapshot(tables, {}, d);
    assert.equal(row.qualified_brands, s.qualification.qualified, `qualified ${d}`);
    assert.equal(row.confirmed_partnerships, s.funnel.confirmed_partnerships_now, `confirmed ${d}`);
    assert.equal(row.confirmed_value_inr, s.value.confirmed_value_inr, `value ${d}`);
    assert.equal(row.confirmed_cash_type_inr, s.value.confirmed_cash_type_inr, `cash-type ${d}`);
    assert.equal(row.meetings_held_cum, s.counts.meetings_held, `meetings ${d}`);
    assert.equal(row.confirmed_goal, s.target.confirmed_partnerships_goal, `goal ${d}`);
  }
});

test('cash is never inferred from reported value: only ledger receipts count, and only up to the cutoff', () => {
  const none = snapshot(tables, {}, 'latest');
  assert.equal(none.cash.received_inr, 0);
  assert.equal(none.cash.has_records, false);
  const app = { payments: [
    { payment_id: 'P1', opportunity_id: 'O001', kind: 'invoice', amount_inr: 200000, date: '2025-03-08' },
    { payment_id: 'P2', opportunity_id: 'O001', kind: 'receipt', amount_inr: 100000, date: '2025-03-10' },
    { payment_id: 'P3', opportunity_id: 'O001', kind: 'receipt', amount_inr: 100000, date: '2025-04-15' },
  ] };
  assert.equal(snapshot(tables, app, '2025-03-09').cash.received_inr, 0);
  assert.equal(snapshot(tables, app, '2025-03-10').cash.received_inr, 100000);
  assert.equal(snapshot(tables, app, '2025-04-11').cash.outstanding_inr, 100000);
  assert.equal(snapshot(tables, app, 'latest').cash.received_inr, 200000);
  // a receipt from one partner does not settle another partner's invoice
  const two = { payments: [{ opportunity_id: 'O001', kind: 'invoice', amount_inr: 200000, date: '2025-03-08' }, { opportunity_id: 'O003', kind: 'receipt', amount_inr: 120000, date: '2025-03-01' }] };
  assert.equal(snapshot(tables, two, 'latest').cash.outstanding_inr, 200000);
});

test('campaign status rules: warm sources scale, cold sources stop, on the full season', () => {
  const s = snapshot(tables, {}, 'latest');
  const st = Object.fromEntries(s.campaigns.map((c) => [c.sponsor_campaign_id, c.rule_status]));
  assert.equal(st.SC01, 'stop');
  assert.equal(st.SC03, 'stop');
  assert.equal(st.SC06, 'stop');
  assert.equal(st.SC02, 'scale');
  assert.equal(st.SC04, 'scale');
  assert.equal(st.SC05, 'scale');
});

test('small samples are reported as not enough data, not as a verdict', () => {
  const s = snapshot(tables, {}, '2025-01-21');
  for (const c of s.campaigns) assert.ok(['insufficient'].includes(c.rule_status), `${c.sponsor_campaign_id} -> ${c.rule_status}`);
});

test('an edit flows through: confirming a stalled deal changes partnerships, value and pipeline', () => {
  const edited = structuredClone(tables);
  edited.opportunity_history.push({ opportunity_name: 'Evergreen Living festival partnership', brand_name: 'Evergreen Living', stage: 'partner_confirmed', proposed_value_inr: 90000, confirmed_value_inr: 90000, owner_name: 'Nisha Rao', effective_at: '2025-04-05T12:00:00+05:30', history_id: 'OH90001', opportunity_id: 'O053', brand_id: 'A052', owner_id: 'T05' });
  const before = snapshot(tables, {}, 'latest');
  const after = snapshot(edited, {}, 'latest');
  assert.equal(after.funnel.confirmed_partnerships_now, before.funnel.confirmed_partnerships_now + 1);
  assert.equal(after.value.confirmed_value_inr, before.value.confirmed_value_inr + 90000);
  assert.equal(after.value.open_pipeline_inr, before.value.open_pipeline_inr - 90000);
  assert.equal(snapshot(edited, {}, '2025-04-04').funnel.confirmed_partnerships_now, before.funnel.confirmed_partnerships_now); // not visible before it happened
});

test('compareDates lists the stage moves between two dates', () => {
  const c = compareDates(tables, {}, '2025-03-15', '2025-03-31');
  assert.equal(c.overall.confirmed_partnerships, 6);
  assert.equal(c.overall.confirmed_value_inr, 2090000 - 1505000);
  assert.ok(c.opportunity_moves.some((m) => m.opportunity_id === 'O006' && m.to === 'withdrawn'));
});

test('projection: nothing left to sell after the event; assumptions are labelled', () => {
  const p = projection(tables, {}, 'latest');
  assert.equal(p.selling_days_left, 0);
  assert.equal(Math.round(p.projected_confirmed_partnerships), 24);
  assert.match(p.cash_basis, /ASSUMPTION/);
  const mid = projection(tables, {}, '2025-03-01');
  assert.ok(mid.projected_confirmed_partnerships > mid.confirmed_now);
  // Net-30 with no advance: only deals confirmed 30+ days before the fest can pay in time.
  const cf = projection(tables, { assumptions: { advance_share: 0, payment_lag_days: 30, slippage: 0 } }, '2025-04-11');
  assert.equal(Math.round(cf.cash_collectible_before_event_inr), 1180000);
  const adv = projection(tables, { assumptions: { advance_share: 1, payment_lag_days: 30, slippage: 0 } }, '2025-04-11');
  assert.equal(Math.round(adv.cash_collectible_before_event_inr), 2000000);
});

test('bottleneck and data-quality helpers run on the real data', () => {
  const s = snapshot(tables, {}, 'latest');
  const b = stageConversion(s);
  assert.equal(b.steps[0].n, 180);
  assert.ok(b.biggest_drop);
  const q = dataQuality(tables, dq);
  assert.equal(q.total_duplicates_removed, 6);
  assert.ok(q.checks.every((c) => c.count === 0), JSON.stringify(q.checks.filter((c) => c.count)));
});

test('latestVersions breaks a same-timestamp tie by the higher history id', () => {
  const m = latestVersions([{ e: 'a', effective_at: '2025-01-01T10:00:00+05:30', history_id: 'H1', s: 'x' }, { e: 'a', effective_at: '2025-01-01T10:00:00+05:30', history_id: 'H2', s: 'y' }], 'e', Infinity);
  assert.equal(m.get('a').s, 'y');
});
