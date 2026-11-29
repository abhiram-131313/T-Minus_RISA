// The browser importer must turn the original workbook into exactly the tables shipped as the seed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readWorkbook, normaliseValue } from '../src/importer.js';
import { cleanTables, snapshot } from '../src/engine.js';

const seed = JSON.parse(readFileSync(new URL('../data/seed.json', import.meta.url)));
const buf = readFileSync(new URL('../data/original/Sponsor_Dataset.xlsx', import.meta.url));

test('importing the original workbook reproduces the seed tables exactly', () => {
  const { tables, missing, sheets_ignored } = readWorkbook(new Uint8Array(buf));
  assert.deepEqual(missing, []);
  assert.deepEqual(sheets_ignored.sort(), ['Field guide', 'Read me']);
  for (const [name, rows] of Object.entries(seed.tables)) {
    assert.equal(tables[name].length, rows.length, `${name} row count`);
    assert.deepEqual(tables[name], rows, `${name} contents`);
  }
});

test('the imported workbook gives the same headline numbers', () => {
  const a = snapshot(cleanTables(readWorkbook(new Uint8Array(buf)).tables).tables, {}, 'latest');
  assert.equal(a.funnel.confirmed_partnerships_now, 24);
  assert.equal(a.value.confirmed_value_inr, 2240000);
  assert.equal(a.qualification.qualified, 60);
});

test('date cells of every shape normalise to India-time ISO text', () => {
  assert.equal(normaliseValue('occurred_at', 45722 + 10 / 24), '2025-03-06T10:00:00+05:30');
  assert.equal(normaliseValue('occurred_at', '2025-03-06 10:00:00'), '2025-03-06T10:00:00+05:30');
  assert.equal(normaliseValue('occurred_at', '2025-03-06T10:00:00+05:30'), '2025-03-06T10:00:00+05:30');
  assert.equal(normaliseValue('history_end', 45767), '2025-04-20');
  assert.equal(normaliseValue('history_end', '2025-04-20'), '2025-04-20');
  assert.equal(normaliseValue('proposed_value_inr', 55000), 55000);
  assert.equal(normaliseValue('origin_interaction_id', ''), null);
});
