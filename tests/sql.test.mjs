// SQL layer tests: queries over the as-of tables must agree with the engine, and the console is read-only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
import { snapshot } from '../src/engine.js';
import { runSql, describeTables, checkReadOnly } from '../src/sqlLayer.js';
import { cleanTables } from '../src/engine.js';

const seed = JSON.parse(readFileSync(new URL('../data/seed.json', import.meta.url)));
const { tables, dq } = cleanTables(seed.tables);
const state = { tables, dq, ref: { team: seed.team, field_guide: seed.field_guide, attendee_campaign_summary: seed.attendee_campaign_summary }, app: { tasks: [], payments: [], campaign_plans: [], bets: [], audit: [] } };
const one = async (sql, asOf = 'latest') => { const r = await runSql(state, 1, sql, asOf); assert.equal(r.error, undefined, r.error); return r.rows[0][0]; };

test('headline numbers by SQL equal the engine, on three dates', async () => {
  for (const d of ['2025-02-25', '2025-03-20', 'latest']) {
    const s = snapshot(tables, state.app, d);
    assert.equal(await one("SELECT COUNT(*) FROM opportunity_asof WHERE stage = 'partner_confirmed'", d), s.funnel.confirmed_partnerships_now, `confirmed ${d}`);
    assert.equal(await one("SELECT COALESCE(SUM(confirmed_value_inr), 0) FROM opportunity_asof", d), s.value.confirmed_value_inr, `value ${d}`);
    assert.equal(await one("SELECT COUNT(*) FROM brand_status_asof WHERE qualification_status = 'qualified'", d), s.qualification.qualified, `qualified ${d}`);
    assert.equal(await one("SELECT COUNT(*) FROM attempts_asof", d), s.counts.attempts, `attempts ${d}`);
    assert.equal(await one("SELECT COUNT(*) FROM interactions_asof WHERE event_type = 'meeting_held'", d), s.counts.meetings_held, `meetings ${d}`);
  }
});

test('raw history tables are de-duplicated and full history', async () => {
  assert.equal(await one('SELECT COUNT(*) FROM sponsor_interactions'), 950);
  assert.equal(await one('SELECT COUNT(*) FROM opportunity_history'), 228);
  assert.equal(await one('SELECT COUNT(*) FROM brand_qualification_history'), 433);
  assert.equal(await one("SELECT COUNT(DISTINCT opportunity_id) FROM opportunity_history WHERE stage = 'partner_confirmed'"), 25); // ever confirmed
});

test('joins and custom maths work: median days from creation to confirmation is about 10', async () => {
  const m = await one("SELECT median(julianday(first_confirmed_at) - julianday(created_at)) FROM opportunity_asof WHERE ever_confirmed = 1");
  assert.ok(m > 9.9 && m < 10.3, String(m));
  const warm = await one("SELECT SUM(o.confirmed_value_inr) FROM opportunity_asof o JOIN sponsor_campaigns c USING (sponsor_campaign_id) WHERE c.channel IN ('introduction', 'web_inbound')");
  assert.equal(warm, 2240000);
});

test('the console refuses anything that is not a single read-only statement', () => {
  for (const bad of ['DELETE FROM brands', 'select 1; select 2', 'DROP TABLE tasks', 'with x as (select 1) insert into tasks select * from x', 'PRAGMA table_info(brands)', '']) {
    assert.equal(checkReadOnly(bad).ok, false, bad);
  }
  assert.equal(checkReadOnly("SELECT 'delete me' AS note").ok, true);
  assert.equal(checkReadOnly('  with a as (select 1 x) select * from a ; ').ok, true);
});

test('a bad query returns an error message instead of throwing', async () => {
  const r = await runSql(state, 1, 'SELECT nope FROM brands');
  assert.match(r.error, /no such column/i);
});

test('describeTables lists every table and explains a column from the field guide', async () => {
  const all = await describeTables(state, 1);
  assert.ok(all.tables.length >= 25);
  const t = await describeTables(state, 1, 'latest', 'opportunity_history');
  const c = t.column_details.find((x) => x.column === 'confirmed_value_inr');
  assert.match(c.meaning, /not cash collected/);
  const st = t.column_details.find((x) => x.column === 'stage');
  assert.ok(st.values.some((v) => v.startsWith('partner_confirmed (25)')));
});
