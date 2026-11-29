// importer.js — read a workbook with the same tabs as the original dataset into source tables,
// and write the current tables back out. Values are copied as supplied; only dates are normalised
// to ISO 8601 with the +05:30 offset the dataset's Read me specifies.
import * as XLSX from 'xlsx';

const SHEET_TO_TABLE = {
  'event': 'event', 'targets': 'targets', 'brands': 'brands',
  'sponsor contacts': 'contacts', 'contacts': 'contacts',
  'sponsor campaigns': 'sponsor_campaigns', 'sponsor_campaigns': 'sponsor_campaigns',
  'sponsor interactions': 'sponsor_interactions', 'sponsor_interactions': 'sponsor_interactions',
  'brand qualification': 'brand_qualification_history', 'brand_qualification_history': 'brand_qualification_history',
  'partner opportunities': 'opportunities', 'opportunities': 'opportunities',
  'opportunity history': 'opportunity_history', 'opportunity_history': 'opportunity_history',
  'sponsor activations': 'sponsor_activations', 'sponsor_activations': 'sponsor_activations',
};
const TABLE_TO_SHEET = { event: 'Event', targets: 'Targets', brands: 'Brands', contacts: 'Sponsor contacts', sponsor_campaigns: 'Sponsor campaigns', sponsor_interactions: 'Sponsor interactions', brand_qualification_history: 'Brand qualification', opportunities: 'Partner opportunities', opportunity_history: 'Opportunity history', sponsor_activations: 'Sponsor activations' };
const DATETIME_COLS = new Set(['created_at', 'occurred_at', 'effective_at', 'linked_at', 'planned_start_at', 'planned_end_at', 'event_starts_at', 'event_ends_at']);
const DATE_COLS = new Set(['history_start', 'history_end']);

/** Excel serial number -> the wall-clock time it shows, as an ISO string. */
function serialToIso(serial) {
  const ms = Math.round((serial - 25569) * 86400000);
  return new Date(ms).toISOString().slice(0, 19);
}

export function normaliseValue(col, v) {
  if (v === undefined || v === '') return null;
  if (DATETIME_COLS.has(col) || DATE_COLS.has(col)) {
    if (v == null) return null;
    let iso;
    if (typeof v === 'number') iso = serialToIso(v);
    else if (v instanceof Date) iso = new Date(v.getTime() - v.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
    else {
      const s = String(v).trim();
      if (/[+-]\d{2}:\d{2}$|Z$/.test(s)) return DATE_COLS.has(col) ? s.slice(0, 10) : s.replace(' ', 'T');
      iso = s.replace(' ', 'T');
      if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) iso += 'T00:00:00';
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(iso)) iso += ':00';
    }
    return DATE_COLS.has(col) ? iso.slice(0, 10) : `${iso}+05:30`;
  }
  if (typeof v === 'number' && Number.isInteger(v)) return v;
  return v;
}

/** Parse an .xlsx ArrayBuffer. Returns { tables, sheets_read, sheets_ignored, missing }. */
export function readWorkbook(data) {
  const wb = XLSX.read(data, { type: 'array', cellDates: false });
  const tables = {}; const read = []; const ignored = [];
  for (const name of wb.SheetNames) {
    const table = SHEET_TO_TABLE[name.trim().toLowerCase().replace(/\.csv$/, '')];
    if (!table) { ignored.push(name); continue; }
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { raw: true, defval: null });
    tables[table] = rows.map((r) => { const o = {}; for (const [k, v] of Object.entries(r)) o[String(k).trim()] = normaliseValue(String(k).trim(), v); return o; });
    read.push(`${name} (${rows.length})`);
  }
  const missing = Object.keys(TABLE_TO_SHEET).filter((t) => !tables[t]);
  return { tables, sheets_read: read, sheets_ignored: ignored, missing };
}

/** Build a workbook from the current tables (and the app's own tables on extra tabs). */
export function buildWorkbook(state) {
  const wb = XLSX.utils.book_new();
  const strip = (rows) => (rows || []).map((r) => { const o = {}; for (const [k, v] of Object.entries(r)) if (!k.startsWith('_')) o[k] = v; return o; });
  for (const [table, sheet] of Object.entries(TABLE_TO_SHEET)) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(strip(state.tables[table])), sheet);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(strip(state.app.tasks)), 'App tasks');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(strip(state.app.payments)), 'App ledger');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(strip(state.app.audit)), 'App change log');
  return wb;
}

/** The current tables as .xlsx bytes. */
export function workbookBytes(state) {
  return XLSX.write(buildWorkbook(state), { type: 'array', bookType: 'xlsx' });
}
