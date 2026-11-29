// store.js — the workspace: source tables, app-native tables, persistence and an audit trail.
// Every change goes through a mutation here, is written to the browser's storage, and is logged,
// so analytics and the copilot always read the same current data.

import seed from '../data/seed.json' with { type: 'json' };
import { cleanTables, PRIMARY_KEYS, DEFAULT_RULES, DEFAULT_ASSUMPTIONS, istIso, istDate, ts } from './engine.js';

const STORAGE_KEY = 'tminus.workspace.v1';
const SCHEMA_VERSION = 3;

export const SOURCE_TABLES = ['event', 'targets', 'brands', 'contacts', 'sponsor_campaigns', 'sponsor_interactions', 'brand_qualification_history', 'opportunities', 'opportunity_history', 'sponsor_activations'];

const ID_FORMAT = {
  brands: ['A', 3], contacts: ['SCON', 3], sponsor_campaigns: ['SC', 2], sponsor_interactions: ['SI', 5],
  brand_qualification_history: ['BQ', 4], opportunities: ['O', 3], opportunity_history: ['OH', 5], sponsor_activations: ['L', 3],
};

function nextId(rows, key, prefix, width) {
  let max = 0;
  for (const r of rows) {
    const m = String(r[key] || '').match(new RegExp(`^${prefix}(\\d+)$`));
    if (m) max = Math.max(max, Number(m[1]));
  }
  return prefix + String(max + 1).padStart(width, '0');
}

const uid = (p) => `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const todayPlus = (n) => istDate(Date.now() + n * 86400000);

function starterTasks() {
  const t = (title, owner_id, due, priority, linked_type, linked_id, rationale) => ({
    task_id: uid('T'), title, description: '', owner_id, due_date: todayPlus(due), status: 'todo', priority,
    linked_type, linked_id, source: 'starter', rationale, created_at: istIso(Date.now()), updated_at: istIso(Date.now()), completed_at: null,
  });
  return [
    t('Open opportunities for the warm-sourced qualified brands that never got one', 'T05', 3, 'high', 'bet', 'B2', 'Qualified brands with no opportunity are listed under Pipeline, Rescue queue.'),
    t('Call every deal stuck in negotiation with a dated offer', 'T01', 5, 'high', 'bet', 'B2', 'Last season every won deal closed within 13 days of opening; these have been idle for weeks.'),
    t('Stop follow-up emails 2 and 3 on Brand Discovery Email', 'T02', 2, 'medium', 'campaign', 'SC01', 'Every reply last season came on the first approach.'),
    t("Send a results report to last season's partners and book renewal calls", 'T01', 7, 'high', 'bet', 'B2', 'Renewals are the first lane in the plan.'),
    t('Draft the two-price rate card: pay on signing, or net-30 at a higher price', 'T03', 4, 'high', 'bet', 'B1', 'Only 59% of cash-type value was signed 30 or more days before the fest.'),
    t('Ask every confirmed partner for two introductions', 'T05', 10, 'medium', 'bet', 'B3', 'Introductions and referrals produced the deals that closed.'),
    t('Publish the self-serve menu with packages at ₹20,000 to ₹25,000', 'T02', 14, 'low', 'bet', 'B4', 'Pilot: route cold positive replies to a priced menu.'),
    t('Log invoices and receipts for confirmed cash partners in Collections', 'T03', 6, 'medium', 'bet', 'B1', 'Cash is not in the source data; the ledger is the only record of it.'),
  ];
}

export function defaultBets() {
  return [
    { bet_id: 'B1', name: 'Cash-first contracts', decision: 'double_down', plan_key: 'cash_first_terms_inr',
      thesis: 'The rate card defaults to pay on signing; paying later costs more. Invoice the day they say yes, send vendor paperwork with the proposal, and start pre-fest deliverables only when money lands.',
      evidence: 'Sourced: only 59% of last season\'s cash-type value was signed 30+ days before the fest, so net-30 terms push 41% past it.',
      confidence: 0.7, effort_person_weeks: 2, budget_inr: 0, spend_inr: 0, owner_id: 'T03', weeks: '1 to 12',
      test: 'First 8 proposals: alternate the two-price card with the old single price. Compare acceptance and days from yes to cash.',
      kpi: { key: 'collection_ratio', label: 'Cash received ÷ confirmed cash-type value', unit: 'pct', scale_at: 0.7, stop_below: 0.4, min_n: 5, n_label: 'confirmed cash-type deals' },
      on_scale: 'Make pay on signing the only default.', on_change: 'Offer 50% on signing and 50% by T-21.', on_stop: 'Revert to net-15 with a T-30 signing deadline.',
      risk: 'Sponsors refuse advance terms and walk away.', results: [] },
    { bet_id: 'B2', name: 'Start at the bottom of last season\'s funnel', decision: 'double_down', plan_key: 'renew_and_rescue_inr',
      thesis: 'Before any new outreach: renew last season\'s partners, reopen deals that stalled at proposal or negotiation, and open an opportunity for every qualified brand that never got one.',
      evidence: 'Sourced: 24 partners to renew, 14 late-stage deals idle 14+ days, 18 qualified brands with no opportunity.',
      confidence: 0.6, effort_person_weeks: 6, budget_inr: 15000, spend_inr: 0, owner_id: 'T01', weeks: '1 to 3',
      test: 'Week 1: ten renewal calls and ten rescue calls. Count meetings booked and deals signed within 14 days.',
      kpi: { key: 'pipeline_freshness', label: 'Open opportunities that moved in the last 14 days', unit: 'pct', scale_at: 0.7, stop_below: 0.4, min_n: 5, n_label: 'open opportunities' },
      on_scale: 'Add an upsell tier to renewal offers.', on_change: 'Have last season\'s owner or an alumni contact make the call; send the results report first.', on_stop: 'Move closers to new warm introductions.',
      risk: 'Partners saw no result last season and will not renew.', results: [] },
    { bet_id: 'B3', name: 'Warm-introduction engine', decision: 'double_down', plan_key: 'new_warm_inr',
      thesis: 'Ask for the introduction before the pitch. Every signature triggers two introduction asks; alumni and creators who already sell to these brands are worked as connectors, with an inbound partner form for the rest.',
      evidence: 'Sourced: all 24 confirmed partnerships came from 44 warm brands; 322 cold approaches produced none.',
      confidence: 0.7, effort_person_weeks: 12, budget_inr: 70000, spend_inr: 0, owner_id: 'T05', weeks: '2 to 9',
      test: 'Week 2: ask 12 partners for two introductions each. Track introductions received per ask and how many reach a meeting.',
      kpi: { key: 'warm_touches_per_week', label: 'Introductions and inbound enquiries per week (last 14 days)', unit: 'num', scale_at: 8, stop_below: 4, min_n: 14, n_label: 'days of activity' },
      on_scale: 'Recruit more connectors.', on_change: 'Add an incentive: a referral fee or extra inventory.', on_stop: 'Stop adding connectors whose introductions do not reach meetings.',
      risk: 'Introductions run dry after the first three weeks, as they did last March.', results: [] },
    { bet_id: 'B4', name: 'Self-serve menu for the long tail', decision: 'pilot', plan_key: 'self_serve_inr',
      thesis: 'Publish prices before the conversation: fixed packages at ₹20,000 to ₹25,000, below the smallest partnership signed last season (₹35,000), that a brand can buy online and pay for at once. Cold replies are routed to the menu instead of a meeting.',
      evidence: 'Assumption: no checkout data exists. Sourced context: 35 cold brands replied positively and none signed.',
      confidence: 0.3, effort_person_weeks: 3, budget_inr: 8000, spend_inr: 0, owner_id: 'T02', weeks: '3 to 5 (pilot)',
      test: 'Two-week pilot: send the menu to the 35 cold brands that replied positively last season, plus new inbound enquiries. Count paid checkouts.',
      kpi: { key: 'manual', label: 'Paid checkouts in the pilot', unit: 'num', scale_at: 6, stop_below: 2, min_n: 30, n_label: 'brands sent the menu' },
      on_scale: 'Open the menu to all cold replies and inbound enquiries.', on_change: 'Reprice or repackage, then rerun for one week.', on_stop: 'Retire the page; ask those brands for referrals instead.',
      risk: 'Cheap packages cannibalise full partnerships.', results: [] },
    { bet_id: 'B5', name: 'Category auction with a closing date', decision: 'deprioritise', plan_key: 'price_and_mix_inr',
      thesis: 'Sell category exclusivity by sealed bid with a deadline at T-45: the buyer names the price and the deadline pulls the signature forward.',
      evidence: 'Sourced context: all 24 deals closed at 100% of the asking price, which suggests the ask was low. Demand for exclusivity is an assumption.',
      confidence: 0.25, effort_person_weeks: 3, budget_inr: 0, spend_inr: 0, owner_id: 'T01', weeks: '4 to 6 (one category)',
      test: 'One category only: Food and beverage, the largest prospect pool. Invite bids for two weeks.',
      kpi: { key: 'manual', label: 'Bidders in the pilot category', unit: 'num', scale_at: 3, stop_below: 2, min_n: 10, n_label: 'brands invited' },
      on_scale: 'Run three more categories.', on_change: 'Switch to "first to sign gets exclusivity".', on_stop: 'Cancel and sell at list price.',
      risk: 'Brands dislike bidding and relationships sour.', results: [] },
  ];
}

function freshApp(tables) {
  return {
    tasks: starterTasks(),
    payments: [],
    campaign_plans: (tables.sponsor_campaigns || []).map((c) => ({ sponsor_campaign_id: c.sponsor_campaign_id, run_state: 'active', decision: null, decision_note: '', decided_at: null, budget_planned_inr: null, spend_to_date_inr: null })),
    bets: defaultBets(),
    rules: { ...DEFAULT_RULES },
    assumptions: { ...DEFAULT_ASSUMPTIONS },
    plan: {},
    audit: [],
    chat: [],
    settings: { asOf: 'latest', copilotOpen: true },
  };
}

export function buildFromSeed(seedData = seed) {
  const { tables, dq } = cleanTables(seedData.tables);
  const ref = { team: seedData.team || [], readme: seedData.readme || [], field_guide: seedData.field_guide || [], attendee_campaign_summary: seedData.attendee_campaign_summary || [], attendee_audience: seedData.attendee_audience || {}, source_file: (seedData.meta && seedData.meta.source_file) || 'workbook' };
  return { v: SCHEMA_VERSION, tables, dq, ref, app: freshApp(tables), original: true };
}

function storage() {
  try { const s = globalThis.localStorage; if (!s) return null; s.getItem('x'); return s; } catch { return null; }
}

export function createStore({ persist = true } = {}) {
  let state;
  let version = 0;
  let saveTimer = null;
  let lastSaved = null;
  let saveError = null;
  const listeners = new Set();
  const store = storage();

  function load() {
    if (persist && store) {
      try {
        const raw = store.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.v === SCHEMA_VERSION && parsed.tables && parsed.app) {
            parsed.app = { ...freshApp(parsed.tables), ...parsed.app, rules: { ...DEFAULT_RULES, ...(parsed.app.rules || {}) }, assumptions: { ...DEFAULT_ASSUMPTIONS, ...(parsed.app.assumptions || {}) } };
            lastSaved = parsed.saved_at || null;
            return parsed;
          }
        }
      } catch (e) { saveError = 'Saved workspace could not be read; loaded the original data.'; }
    }
    return buildFromSeed();
  }

  function flush() {
    if (!persist || !store) return;
    try {
      const saved_at = new Date().toISOString();
      store.setItem(STORAGE_KEY, JSON.stringify({ ...state, saved_at }));
      lastSaved = saved_at; saveError = null;
    } catch (e) { saveError = 'Could not save to this browser (storage full or blocked). Changes last until you close the tab.'; }
    for (const fn of listeners) fn();
  }

  function touch({ save = true, data = true } = {}) {
    // `version` counts changes to data that analytics read; chat and view settings do not bump it.
    if (data) version++;
    state = { ...state, app: { ...state.app }, tables: data ? { ...state.tables } : state.tables };
    if (save) { clearTimeout(saveTimer); saveTimer = setTimeout(flush, 250); }
    for (const fn of listeners) fn();
  }

  function audit(actor, action, table, rowId, summary, changes) {
    const entry = { audit_id: uid('AU'), at: istIso(Date.now()), actor, action, table, row_id: rowId == null ? null : String(rowId), summary, changes: changes ? JSON.stringify(changes) : null };
    state.app.audit = [entry, ...(state.app.audit || [])].slice(0, 400);
    if (table && SOURCE_TABLES.includes(table)) state.original = false;
  }

  const ownerName = (id) => (state.ref.team.find((t) => t.owner_id === id) || {}).owner_name || null;

  state = load();

  const api = {
    get state() { return state; },
    get version() { return version; },
    get lastSaved() { return lastSaved; },
    get saveError() { return saveError; },
    get canPersist() { return !!(persist && store); },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    ownerName,
    flush,

    // ----- generic row edits on source tables (the Data screen) -----
    updateRow(table, pk, patch, actor = 'you') {
      const key = PRIMARY_KEYS[table];
      const rows = state.tables[table] || [];
      const i = rows.findIndex((r) => String(r[key]) === String(pk));
      if (i < 0) return false;
      const changes = {};
      for (const [k, v] of Object.entries(patch)) if (rows[i][k] !== v) changes[k] = [rows[i][k] ?? null, v];
      if (!Object.keys(changes).length) return false;
      const next = { ...rows[i], ...patch };
      state.tables[table] = rows.map((r, j) => (j === i ? next : r));
      audit(actor, 'update', table, pk, `Edited ${table} ${pk}: ${Object.keys(changes).join(', ')}`, changes);
      touch();
      return true;
    },
    insertRow(table, row, actor = 'you') {
      const key = PRIMARY_KEYS[table];
      const rows = state.tables[table] || [];
      const next = { ...row };
      if (key && (next[key] == null || next[key] === '' || rows.some((r) => String(r[key]) === String(next[key])))) {
        const f = ID_FORMAT[table];
        next[key] = f ? nextId(rows, key, f[0], f[1]) : uid(table);
      }
      next._origin = 'app';
      state.tables[table] = [...rows, next];
      audit(actor, 'insert', table, next[key], `Added a row to ${table}: ${next[key]}`, null);
      touch();
      return next;
    },
    deleteRow(table, pk, actor = 'you') {
      const key = PRIMARY_KEYS[table];
      const rows = state.tables[table] || [];
      if (!rows.some((r) => String(r[key]) === String(pk))) return false;
      state.tables[table] = rows.filter((r) => String(r[key]) !== String(pk));
      audit(actor, 'delete', table, pk, `Deleted ${table} ${pk}`, null);
      touch();
      return true;
    },

    // ----- business actions: append a new full-state version, never overwrite history -----
    moveOpportunity({ opportunity_id, stage, proposed_value_inr, confirmed_value_inr, effective_at, owner_id }, actor = 'you') {
      const opp = (state.tables.opportunities || []).find((o) => o.opportunity_id === opportunity_id);
      if (!opp) return null;
      const prior = (state.tables.opportunity_history || []).filter((h) => h.opportunity_id === opportunity_id).sort((a, b) => ts(a.effective_at) - ts(b.effective_at)).pop() || {};
      const proposed = proposed_value_inr != null && proposed_value_inr !== '' ? Number(proposed_value_inr) : Number(prior.proposed_value_inr) || 0;
      const oid = owner_id || prior.owner_id || null;
      const row = {
        opportunity_name: opp.opportunity_name, brand_name: opp.brand_name, stage,
        proposed_value_inr: proposed,
        confirmed_value_inr: stage === 'partner_confirmed' ? (confirmed_value_inr != null && confirmed_value_inr !== '' ? Number(confirmed_value_inr) : proposed) : 0,
        owner_name: ownerName(oid) || prior.owner_name || null,
        effective_at: effective_at || istIso(Date.now()),
        history_id: nextId(state.tables.opportunity_history || [], 'history_id', 'OH', 5),
        opportunity_id, brand_id: opp.brand_id, owner_id: oid, _origin: 'app',
      };
      state.tables.opportunity_history = [...(state.tables.opportunity_history || []), row];
      audit(actor, 'insert', 'opportunity_history', row.history_id, `${opp.brand_name}: stage ${prior.stage || 'none'} to ${stage}, effective ${String(row.effective_at).slice(0, 10)}`, { stage: [prior.stage ?? null, stage] });
      touch();
      return row;
    },
    createOpportunity({ brand_id, sponsor_campaign_id, support_type = 'cash', proposed_value_inr = 0, owner_id, created_at, primary_contact_id }, actor = 'you') {
      const brand = (state.tables.brands || []).find((b) => b.brand_id === brand_id);
      if (!brand) return null;
      const camp = (state.tables.sponsor_campaigns || []).find((c) => c.sponsor_campaign_id === sponsor_campaign_id) || {};
      const contact = (state.tables.contacts || []).find((c) => c.contact_id === primary_contact_id) || (state.tables.contacts || []).find((c) => c.brand_id === brand_id) || {};
      const at = created_at || istIso(Date.now());
      const opp = {
        opportunity_name: `${brand.brand_name} festival partnership`, brand_name: brand.brand_name, primary_contact_name: contact.contact_name || null,
        originating_campaign_name: camp.campaign_name || null, support_type, created_at: at,
        opportunity_id: nextId(state.tables.opportunities || [], 'opportunity_id', 'O', 3), brand_id, primary_contact_id: contact.contact_id || null, sponsor_campaign_id: sponsor_campaign_id || null, _origin: 'app',
      };
      state.tables.opportunities = [...(state.tables.opportunities || []), opp];
      audit(actor, 'insert', 'opportunities', opp.opportunity_id, `Opened an opportunity for ${brand.brand_name}`, null);
      touch({ save: false });
      api.moveOpportunity({ opportunity_id: opp.opportunity_id, stage: 'prospecting', proposed_value_inr, effective_at: at, owner_id }, actor);
      return opp;
    },
    setTarget({ qualified_brands_goal, confirmed_partnerships_goal, target_version, effective_at }, actor = 'you') {
      const row = { effective_at: effective_at || istIso(Date.now()), qualified_brands_goal: Number(qualified_brands_goal), confirmed_partnerships_goal: Number(confirmed_partnerships_goal), target_version: target_version || 'Plan set in app', _origin: 'app' };
      state.tables.targets = [...(state.tables.targets || []).filter((t) => t.effective_at !== row.effective_at), row];
      audit(actor, 'insert', 'targets', row.effective_at, `New target version: ${row.qualified_brands_goal} qualified brands, ${row.confirmed_partnerships_goal} confirmed partnerships`, null);
      touch();
      return row;
    },

    // ----- campaigns -----
    addCampaign({ campaign_name, channel, objective, audience, owner_id, planned_start_at, planned_end_at }, actor = 'you') {
      const row = { campaign_name, channel, objective: objective || '', audience: audience || '', owner_name: ownerName(owner_id), planned_start_at: planned_start_at || null, planned_end_at: planned_end_at || null, created_at: istIso(Date.now()),
        sponsor_campaign_id: nextId(state.tables.sponsor_campaigns || [], 'sponsor_campaign_id', 'SC', 2), owner_id: owner_id || null, _origin: 'app' };
      state.tables.sponsor_campaigns = [...(state.tables.sponsor_campaigns || []), row];
      state.app.campaign_plans = [...state.app.campaign_plans, { sponsor_campaign_id: row.sponsor_campaign_id, run_state: 'active', decision: null, decision_note: '', decided_at: null, budget_planned_inr: null, spend_to_date_inr: null }];
      audit(actor, 'insert', 'sponsor_campaigns', row.sponsor_campaign_id, `Created campaign ${campaign_name}`, null);
      touch();
      return row;
    },
    setCampaignPlan(sponsor_campaign_id, patch, actor = 'you') {
      const plans = state.app.campaign_plans || [];
      const cur = plans.find((p) => p.sponsor_campaign_id === sponsor_campaign_id) || { sponsor_campaign_id, run_state: 'active' };
      const next = { ...cur, ...patch };
      if ('decision' in patch) next.decided_at = istIso(Date.now());
      state.app.campaign_plans = [...plans.filter((p) => p.sponsor_campaign_id !== sponsor_campaign_id), next];
      audit(actor, 'update', 'campaign_plans', sponsor_campaign_id, `Campaign ${sponsor_campaign_id}: ${Object.entries(patch).map(([k, v]) => `${k} = ${v === '' || v == null ? 'blank' : v}`).join(', ')}`, patch);
      touch();
      return next;
    },

    // ----- tasks -----
    addTask(task, actor = 'you') {
      const now = istIso(Date.now());
      const row = { task_id: uid('T'), title: '', description: '', owner_id: null, due_date: null, status: 'todo', priority: 'medium', linked_type: null, linked_id: null, source: actor === 'you' ? 'manual' : 'copilot', rationale: '', created_at: now, updated_at: now, completed_at: null, ...task };
      state.app.tasks = [row, ...state.app.tasks];
      audit(actor, 'insert', 'tasks', row.task_id, `Task created: ${row.title}`, null);
      touch();
      return row;
    },
    updateTask(task_id, patch, actor = 'you') {
      const cur = state.app.tasks.find((t) => t.task_id === task_id);
      if (!cur) return null;
      const next = { ...cur, ...patch, updated_at: istIso(Date.now()) };
      if (patch.status === 'done' && cur.status !== 'done') next.completed_at = next.updated_at;
      if (patch.status && patch.status !== 'done') next.completed_at = null;
      state.app.tasks = state.app.tasks.map((t) => (t.task_id === task_id ? next : t));
      audit(actor, 'update', 'tasks', task_id, `Task "${cur.title}": ${Object.keys(patch).join(', ')} changed`, patch);
      touch();
      return next;
    },
    deleteTask(task_id, actor = 'you') {
      const cur = state.app.tasks.find((t) => t.task_id === task_id);
      if (!cur) return false;
      state.app.tasks = state.app.tasks.filter((t) => t.task_id !== task_id);
      audit(actor, 'delete', 'tasks', task_id, `Task deleted: ${cur.title}`, null);
      touch();
      return true;
    },

    // ----- collections ledger (the only place cash exists) -----
    addPayment({ opportunity_id, kind, amount_inr, date, note }, actor = 'you') {
      const opp = (state.tables.opportunities || []).find((o) => o.opportunity_id === opportunity_id) || {};
      const row = { payment_id: uid('P'), opportunity_id, brand_id: opp.brand_id || null, brand_name: opp.brand_name || null, kind: kind === 'invoice' ? 'invoice' : 'receipt', amount_inr: Number(amount_inr) || 0, date: String(date || istDate(Date.now())).slice(0, 10), note: note || '', entered_at: istIso(Date.now()) };
      state.app.payments = [...state.app.payments, row];
      audit(actor, 'insert', 'payments', row.payment_id, `${row.kind === 'invoice' ? 'Invoice' : 'Receipt'} of ₹${row.amount_inr.toLocaleString('en-IN')} logged for ${row.brand_name || opportunity_id} dated ${row.date}`, null);
      touch();
      return row;
    },
    deletePayment(payment_id, actor = 'you') {
      state.app.payments = state.app.payments.filter((p) => p.payment_id !== payment_id);
      audit(actor, 'delete', 'payments', payment_id, 'Ledger entry deleted', null);
      touch();
    },

    // ----- bets, rules, assumptions, plan -----
    updateBet(bet_id, patch, actor = 'you') {
      state.app.bets = state.app.bets.map((b) => (b.bet_id === bet_id ? { ...b, ...patch, kpi: patch.kpi ? { ...b.kpi, ...patch.kpi } : b.kpi } : b));
      audit(actor, 'update', 'bets', bet_id, `Bet ${bet_id}: ${Object.keys(patch).join(', ')} changed`, null);
      touch();
    },
    logBetResult(bet_id, { date, value, n, note }, actor = 'you') {
      state.app.bets = state.app.bets.map((b) => (b.bet_id === bet_id ? { ...b, results: [...(b.results || []), { date: date || istDate(Date.now()), value: Number(value), n: Number(n) || 0, note: note || '' }] } : b));
      audit(actor, 'insert', 'bets', bet_id, `Result logged for bet ${bet_id}: ${value} (n = ${n || 0})`, null);
      touch();
    },
    setRules(patch, actor = 'you') { state.app.rules = { ...state.app.rules, ...patch }; audit(actor, 'update', 'rules', null, `Rule thresholds changed: ${Object.keys(patch).join(', ')}`, patch); touch(); },
    setAssumptions(patch, actor = 'you') { state.app.assumptions = { ...state.app.assumptions, ...patch }; audit(actor, 'update', 'assumptions', null, `Projection assumptions changed: ${Object.keys(patch).join(', ')}`, patch); touch(); },
    setPlan(scenario, patch, actor = 'you') { state.app.plan = { ...state.app.plan, [scenario]: { ...(state.app.plan[scenario] || {}), ...patch } }; audit(actor, 'update', 'plan', scenario, `Plan (${scenario}) inputs changed: ${Object.keys(patch).join(', ')}`, patch); touch(); },
    resetPlan(scenario) { const p = { ...state.app.plan }; delete p[scenario]; state.app.plan = p; touch(); },
    setSetting(key, value) { state.app.settings = { ...state.app.settings, [key]: value }; touch({ data: false }); },
    setChat(chat) { state.app.chat = chat.slice(-60); touch({ data: false }); },

    // ----- workspace -----
    resetToOriginal() {
      state = buildFromSeed();
      audit('you', 'reset', null, null, 'Workspace reset to the original dataset', null);
      state.original = true;
      touch();
    },
    replaceSourceTables(rawTables, label) {
      const { tables, dq } = cleanTables(rawTables);
      const known = new Set((tables.sponsor_campaigns || []).map((c) => c.sponsor_campaign_id));
      const plans = (state.app.campaign_plans || []).filter((p) => known.has(p.sponsor_campaign_id));
      for (const id of known) if (!plans.some((p) => p.sponsor_campaign_id === id)) plans.push({ sponsor_campaign_id: id, run_state: 'active', decision: null, decision_note: '', decided_at: null, budget_planned_inr: null, spend_to_date_inr: null });
      state = { ...state, tables, dq, original: false, ref: { ...state.ref, source_file: label || 'imported workbook' }, app: { ...state.app, campaign_plans: plans } };
      audit('you', 'import', null, null, `Imported ${label || 'a workbook'}: ${Object.entries(dq).map(([t, r]) => `${t} ${r.unique_rows}`).join(', ')}`, null);
      touch();
      return dq;
    },
    exportWorkspace() { return JSON.stringify({ ...state, exported_at: new Date().toISOString() }); },
    importWorkspace(json) {
      const parsed = typeof json === 'string' ? JSON.parse(json) : json;
      if (!parsed || !parsed.tables || !parsed.app) throw new Error('This file is not a T-Minus workspace export.');
      state = { v: SCHEMA_VERSION, tables: parsed.tables, dq: parsed.dq || {}, ref: parsed.ref || state.ref, original: false, app: { ...freshApp(parsed.tables), ...parsed.app } };
      audit('you', 'import', null, null, 'Workspace restored from an export file', null);
      touch();
    },
    /** How the current source tables differ from the original dataset: used by the Data screen and the copilot. */
    diffFromOriginal() {
      const orig = buildFromSeed().tables;
      const out = [];
      for (const t of SOURCE_TABLES) {
        const key = PRIMARY_KEYS[t];
        const a = new Map((orig[t] || []).map((r) => [String(r[key]), r]));
        const b = new Map((state.tables[t] || []).map((r) => [String(r[key]), r]));
        let added = 0; let removed = 0; let changed = 0;
        for (const [k, row] of b) {
          if (!a.has(k)) { added++; continue; }
          const o = a.get(k);
          if (Object.keys({ ...o, ...row }).some((f) => !f.startsWith('_') && (o[f] ?? null) !== (row[f] ?? null))) changed++;
        }
        for (const k of a.keys()) if (!b.has(k)) removed++;
        if (added || removed || changed) out.push({ table: t, rows_added: added, rows_removed: removed, rows_changed: changed });
      }
      return out;
    },
  };
  return api;
}
