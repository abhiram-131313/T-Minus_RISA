// plan.js — Decide: the target model, the five bets ranked against each other, and the projection's assumptions.
import { html, useState, useMemo, useApp, inr, pct, num, Status, Prov, Field, NumInput, TextInput, OwnerSelect, Caret, Meter, titleCase, today, fmtDate } from './kit.js';
import { StackedBars } from './charts.js';
import { runPlan, sensitivity, PLAN_ASSUMPTIONS } from '../planner.js';
import { betStatuses, horizonMs, DEFAULT_ASSUMPTIONS } from '../engine.js';

const PARTS = [
  { key: 'renew_and_rescue_inr', name: 'Renew and rescue', color: 'var(--series-1)' },
  { key: 'new_warm_inr', name: 'New warm brands', color: 'var(--series-2)' },
  { key: 'cash_first_terms_inr', name: 'Cash-first terms', color: 'var(--series-3)' },
  { key: 'price_and_mix_inr', name: 'Price and mix', color: 'var(--series-4)', dark: true },
  { key: 'self_serve_inr', name: 'Self-serve menu', color: 'var(--series-5)' },
];

const INPUTS = [
  ['renew_rate', "Share of last season's partners who renew", 0.01, 'pct'],
  ['rescue_rate', 'Share of rescue accounts that sign', 0.01, 'pct'],
  ['new_warm_brands', 'New warm brands this season', 1, 'num'],
  ['price_uplift', 'Price rise on the average deal', 0.01, 'pct'],
  ['inventory_cap', 'Full partnerships the fest can deliver', 1, 'num'],
  ['closers', 'People closing deals', 1, 'num'],
  ['meetings_per_closer_week', 'Meetings per closer per week', 1, 'num'],
  ['selling_weeks', 'Selling weeks', 1, 'num'],
  ['advance_share', 'Share of value paid on signing', 0.01, 'pct'],
  ['payment_lag_days', 'Days to pay for everyone else', 1, 'num'],
  ['signing_shift_days', 'Days earlier that deals sign', 1, 'num'],
  ['self_serve_units', 'Self-serve packages sold', 1, 'num'],
  ['self_serve_price_inr', 'Self-serve package price ₹', 1000, 'num'],
];

function TargetModel() {
  const { store, state } = useApp();
  const [sc, setSc] = useState('base');
  const app = useMemo(() => ({ ...state.app, ref: state.ref }), [state]);
  const base = useMemo(() => runPlan(state.tables, app, 'base'), [state]);
  const stretch = useMemo(() => runPlan(state.tables, app, 'stretch'), [state]);
  const p = sc === 'base' ? base : stretch;
  const sens = useMemo(() => sensitivity(state.tables, app, sc), [state, sc]);
  const B = p.baseline;
  const edited = state.app.plan && state.app.plan[sc] && Object.keys(state.app.plan[sc]).length > 0;
  return html`<section>
    <div class="spread" style=${{ marginBottom: '10px' }}>
      <div class="row" role="group" aria-label="Scenario">
        ${['base', 'stretch'].map((k) => html`<button class=${`btn ${sc === k ? 'primary' : ''}`} aria-pressed=${sc === k} onClick=${() => setSc(k)}>${titleCase(k)}</button>`)}
        ${edited && html`<button class="btn quiet sm" onClick=${() => store.resetPlan(sc)}>Reset ${sc} inputs</button>`}
      </div>
      <span class="small muted">Cash before the fest = partners signed × average deal × cash-type share × share collected in time + prepaid packages</span>
    </div>

    <div class="band" style=${{ marginBottom: '14px' }} data-testid="plan-kpis">
      <div class="tile"><div class="label">Cash in the bank before the fest <${Prov} kind="assume" text="Plan" /></div><div class="value num" data-testid="plan-cash">${inr(p.cash_before_fest_inr)}</div><div class="sub">${num(p.multiple_of_last_season_cash_type, 2)}× last season's reported cash-type value (${inr(B.confirmed_cash_type_inr)})</div></div>
      <div class="tile"><div class="label">Partners signed</div><div class="value num">${num(p.partners_signed, 1)}<small>of ${num(p.partners_demand, 1)} demand</small></div><div class="sub">Limited by ${p.binding_constraint}. Last season: ${B.partners_confirmed}.</div></div>
      <div class="tile"><div class="label">Average deal</div><div class="value num">${inr(p.average_deal_inr, { compact: false })}</div><div class="sub">Last season ${inr(B.avg_deal_inr, { compact: false })}; ${pct(p.cash_type_share)} cash-type</div></div>
      <div class="tile"><div class="label">Collected before the fest</div><div class="value num">${pct(p.collection_rate)}</div><div class="sub">${pct(p.baseline_collection_rate)} if everyone pays ${p.inputs.payment_lag_days} days after signing on last season's dates</div></div>
      <div class="tile"><div class="label">Meetings needed</div><div class="value num">${num(p.meetings_needed)}<small>of ${p.meeting_capacity} capacity</small></div><div class="sub">${num(B.meetings_per_deal, 1)} meetings per deal last season (${B.meetings_held} for ${B.partners_confirmed})</div></div>
    </div>

    <div class="grid-2">
      <div>
        <h3 style=${{ marginBottom: '8px' }}>Where the partners come from</h3>
        <div class="table-wrap"><table class="t"><thead><tr><th>Lane</th><th class="right">Accounts</th><th class="right">Conversion</th><th class="right">Partners</th><th class="right">Cash-type value</th></tr></thead>
          <tbody>${p.lanes.map((l) => html`<tr><td>${l.label}</td><td class="right num">${num(l.accounts)} <${Prov} kind=${l.accounts_basis === 'sourced' ? 'source' : 'assume'} text="" /></td><td class="right num">${pct(l.rate, 1)} <${Prov} kind=${l.rate_basis === 'sourced' ? 'source' : 'assume'} text="" /></td><td class="right num">${num(l.partners, 1)}</td><td class="right num">${inr(l.cash_type_value_inr)}</td></tr>`)}
          <tr><td><b>Total</b>${p.binding_constraint !== 'demand' ? html` <span class="chip warn">capped by ${p.binding_constraint}</span>` : ''}</td><td></td><td></td><td class="right num"><b>${num(p.partners_signed, 1)}</b></td><td class="right num"><b>${inr(p.cash_type_value_inr)}</b></td></tr></tbody></table></div>
        <p class="small" style=${{ marginTop: '8px' }} data-testid="plan-funnel"><b>The funnel this needs:</b> ${num(p.brands_worked)} brands worked, ${num(p.meetings_needed)} meetings, ${num(p.proposals_planned)} proposals, ${num(p.partners_signed)} partners signed. Last season: ${B.brands_worked} brands, ${B.meetings_held} meetings, ${B.proposals_sent} proposals, ${B.partners_confirmed} partners.</p>
        <p class="small muted" style=${{ marginTop: '6px' }}><${Prov} kind="source" text="Counted from the season data" /> <span style=${{ marginLeft: '10px' }}><${Prov} kind="assume" text="Chosen by the team" /></span>. Warm conversion (${pct(B.warm_rate, 1)}) is last season's ${B.warm_brands_signed} signed of ${B.warm_brands} warm brands. Cold sources: ${B.cold_attempts} approaches, ${B.cold_confirmed} confirmed.</p>

        <h3 style=${{ margin: '18px 0 8px' }}>The target split across the five bets</h3>
        <div class="panel pad">
          <${StackedBars} parts=${PARTS} format=${(v) => inr(v)} rows=${[{ label: 'Base', parts: PARTS.map((q) => ({ key: q.key, value: base.decomposition[q.key] })) }, { label: 'Stretch', parts: PARTS.map((q) => ({ key: q.key, value: stretch.decomposition[q.key] })) }]} />
          <p class="small muted" style=${{ marginTop: '8px' }}>Lanes are valued at last season's price and at the collection rate without advance terms, so the parts add up without double counting. Last season for scale: ${inr(B.confirmed_cash_type_inr)} cash-type value reported; how much was banked before the fest was not recorded.</p>
        </div>
      </div>

      <div>
        <h3 style=${{ marginBottom: '8px' }}>Inputs for ${sc} <${Prov} kind="assume" /></h3>
        <div class="panel pad"><div class="form-grid">
          ${INPUTS.map(([k, label, step, kind]) => html`<${Field} label=${label} hint=${kind === 'pct' ? `${pct(p.inputs[k])}` : null}><${NumInput} cls="input num" width=${130} value=${p.inputs[k]} step=${step} min="0" label=${label} onCommit=${(v) => v != null && store.setPlan(sc, { [k]: v })} /><//>`)}
        </div></div>
        <h3 style=${{ margin: '18px 0 8px' }}>Which input moves the answer most</h3>
        <div class="table-wrap"><table class="t"><thead><tr><th>Input, moved 20% each way</th><th class="right">Low</th><th class="right">High</th><th class="right">Swing</th></tr></thead>
          <tbody>${sens.map((s) => html`<tr><td>${(INPUTS.find((i) => i[0] === s.input) || [0, s.input])[1]}</td><td class="right num">${inr(Math.min(s.cash_at_minus_20pct, s.cash_at_plus_20pct))}</td><td class="right num">${inr(Math.max(s.cash_at_minus_20pct, s.cash_at_plus_20pct))}</td><td class="right num"><b>${inr(s.swing_inr)}</b></td></tr>`)}</tbody></table></div>
        ${p.reported_value_per_visitor_inr != null && html`<p class="note" style=${{ marginTop: '12px' }}>Sanity check: this plan needs ${inr(p.reported_value_per_visitor_inr, { compact: false })} of reported sponsor value per verified visitor, against ${inr(p.last_season_value_per_visitor_inr, { compact: false })} last season (${num(B.visitors)} verified external visitors, from the attendee dataset).</p>`}
      </div>
    </div>
  </section>`;
}

function BetRow({ b, st, rank, score, cashBase, cashStretch }) {
  const { store, state, toast } = useApp();
  const [open, setOpen] = useState(false);
  const [log, setLog] = useState({ date: today(), value: '', n: '' });
  const k = b.kpi;
  const show = (v) => (v == null ? '—' : k.unit === 'pct' ? pct(v) : num(v, 1));
  const max = k.unit === 'pct' ? 1 : Math.max(k.scale_at * 1.5, st.value || 0);
  return html`
    <tr data-bet=${b.bet_id}>
      <td><button class="expander" aria-expanded=${open} aria-label=${`Details for ${b.name}`} onClick=${() => setOpen(!open)}><${Caret} open=${open} /></button></td>
      <td class="num"><b>${rank}</b></td>
      <td><b>${b.name}</b><br /><span class="faint small">${b.weeks ? `Weeks ${b.weeks}` : ''}</span></td>
      <td><select class="select sm" value=${b.decision} aria-label=${`Decision for ${b.name}`} onChange=${(e) => store.updateBet(b.bet_id, { decision: e.target.value })}><option value="double_down">Double down</option><option value="pilot">Pilot, capped</option><option value="deprioritise">Deprioritise</option><option value="reject">Reject</option></select></td>
      <td class="right num">${inr(cashBase)}<br /><span class="faint small">${inr(cashStretch)} stretch</span></td>
      <td class="right"><${NumInput} value=${b.confidence} step="0.05" min="0" max="1" width=${64} label=${`Confidence for ${b.name}`} onCommit=${(v) => v != null && store.updateBet(b.bet_id, { confidence: v })} /></td>
      <td class="right"><${NumInput} value=${b.effort_person_weeks} step="1" min="1" width=${60} label=${`Effort for ${b.name}`} onCommit=${(v) => v != null && store.updateBet(b.bet_id, { effort_person_weeks: v })} /></td>
      <td class="right num"><b>${num(score, 2)}</b></td>
      <td class="right"><${NumInput} value=${b.budget_inr} step="1000" min="0" width=${84} label=${`Budget for ${b.name}`} onCommit=${(v) => store.updateBet(b.bet_id, { budget_inr: v || 0 })} /></td>
      <td class="right"><${NumInput} value=${b.spend_inr} step="1000" min="0" width=${84} label=${`Spend for ${b.name}`} onCommit=${(v) => store.updateBet(b.bet_id, { spend_inr: v || 0 })} /></td>
      <td style=${{ minWidth: '170px' }}><div class="small">${k.label}</div><div class="row"><b class="num">${show(st.value)}</b><div class="grow"><${Meter} thin value=${st.value || 0} max=${max} tick=${k.scale_at} title=${`Scale at ${show(k.scale_at)}, stop below ${show(k.stop_below)}`} /></div></div><div class="faint small">n = ${st.n} ${k.n_label}</div></td>
      <td><${Status} kind=${st.verdict} /></td>
    </tr>
    ${open && html`<tr><td class="detail" colspan="12">
      <div class="grid-2">
        <dl class="kv">
          <dt>The idea</dt><dd>${b.thesis}</dd>
          <dt>Evidence</dt><dd>${b.evidence}</dd>
          <dt>How to test</dt><dd>${b.test}</dd>
          <dt>Biggest risk</dt><dd>${b.risk}</dd>
          <dt>Owner</dt><dd><${OwnerSelect} cls="select sm" value=${b.owner_id} onChange=${(v) => store.updateBet(b.bet_id, { owner_id: v })} team=${state.ref.team} /></dd>
        </dl>
        <div>
          <table class="t"><thead><tr><th>Signal reads</th><th>Threshold</th><th>Then</th></tr></thead><tbody>
            <tr><td><${Status} kind="scale" /></td><td class="nowrap">at or above <${NumInput} value=${k.scale_at} step=${k.unit === 'pct' ? 0.05 : 1} width=${64} label="Scale threshold" onCommit=${(v) => v != null && store.updateBet(b.bet_id, { kpi: { scale_at: v } })} /></td><td>${b.on_scale}</td></tr>
            <tr><td><${Status} kind="change" /></td><td>between</td><td>${b.on_change}</td></tr>
            <tr><td><${Status} kind="stop" /></td><td class="nowrap">below <${NumInput} value=${k.stop_below} step=${k.unit === 'pct' ? 0.05 : 1} width=${64} label="Stop threshold" onCommit=${(v) => v != null && store.updateBet(b.bet_id, { kpi: { stop_below: v } })} /></td><td>${b.on_stop}</td></tr>
            <tr><td><${Status} kind="insufficient" /></td><td class="nowrap">fewer than <${NumInput} value=${k.min_n} step="1" width=${64} label="Minimum sample" onCommit=${(v) => v != null && store.updateBet(b.bet_id, { kpi: { min_n: v } })} /> ${k.n_label}</td><td>Keep the test running; do not decide yet.</td></tr>
          </tbody></table>
          ${st.note && html`<p class="note" style=${{ marginTop: '8px' }}>${st.note}</p>`}
          ${k.key === 'manual' && html`<div class="row wrap" style=${{ marginTop: '10px' }}>
            <span class="small muted">Log a pilot result:</span>
            <input class="input sm" type="date" value=${log.date} aria-label="Result date" onInput=${(e) => setLog({ ...log, date: e.target.value })} />
            <input class="input sm num" type="number" placeholder=${k.label} style=${{ width: '150px' }} value=${log.value} aria-label="Result value" onInput=${(e) => setLog({ ...log, value: e.target.value })} />
            <input class="input sm num" type="number" placeholder=${k.n_label} style=${{ width: '150px' }} value=${log.n} aria-label="Sample size" onInput=${(e) => setLog({ ...log, n: e.target.value })} />
            <button class="btn sm" disabled=${log.value === ''} onClick=${() => { store.logBetResult(b.bet_id, log); setLog({ date: today(), value: '', n: '' }); toast('Result logged'); }}>Log result</button>
            ${(b.results || []).length > 0 && html`<span class="small muted">${b.results.length} logged; latest ${fmtDate(b.results[b.results.length - 1].date)}</span>`}
          </div>`}
        </div>
      </div>
    </td></tr>`}`;
}

function Bets() {
  const { state, snap, asOf } = useApp();
  const app = useMemo(() => ({ ...state.app, ref: state.ref }), [state]);
  const base = useMemo(() => runPlan(state.tables, app, 'base'), [state]);
  const stretch = useMemo(() => runPlan(state.tables, app, 'stretch'), [state]);
  const sts = useMemo(() => betStatuses(state.app, snap, horizonMs(state.tables, asOf)), [state, snap]);
  const rows = state.app.bets.map((b) => {
    const cashBase = base.decomposition[b.plan_key] || 0;
    return { b, st: sts.find((s) => s.bet_id === b.bet_id), cashBase, cashStretch: stretch.decomposition[b.plan_key] || 0, score: b.effort_person_weeks > 0 ? ((cashBase / 100000) * b.confidence) / b.effort_person_weeks : 0 };
  }).sort((x, y) => y.score - x.score || y.cashStretch - x.cashStretch);
  const B = base.baseline;
  const budget = state.app.bets.reduce((a, b) => a + (Number(b.budget_inr) || 0), 0);
  const spend = state.app.bets.reduce((a, b) => a + (Number(b.spend_inr) || 0), 0);
  const fu = snap.diagnostics;
  const maxDeal = Math.max(0, ...snap.rows.opportunities.filter((o) => o.stage === 'partner_confirmed').map((o) => o.confirmed_value_inr));
  return html`<section>
    <p class="lede">Ranked by expected cash before the fest (base, ₹ lakh) × confidence ÷ effort in person-weeks. Change a confidence or an effort and the order updates. Each bet has one signal with scale and stop thresholds; a bet with too little data reads "not enough data" rather than a verdict.</p>
    <div class="table-wrap" data-testid="bets-table"><table class="t">
      <thead><tr><th></th><th>Rank</th><th>Bet</th><th>Decision</th><th class="right">Expected cash</th><th class="right">Confidence</th><th class="right">Effort (pw)</th><th class="right">Score</th><th class="right">Budget ₹</th><th class="right">Spent ₹</th><th>Signal on the selected date</th><th>Reads as</th></tr></thead>
      <tbody>${rows.map((r, i) => html`<${BetRow} key=${r.b.bet_id} b=${r.b} st=${r.st} rank=${i + 1} score=${r.score} cashBase=${r.cashBase} cashStretch=${r.cashStretch} />`)}</tbody>
    </table></div>
    <p class="small muted" style=${{ marginTop: '8px' }}>Budget across the five bets: ${inr(budget, { compact: false })} planned, ${inr(spend, { compact: false })} spent. <${Prov} kind="assume" text="Confidence, effort, budgets and thresholds are the team's" /></p>

    <h2 style=${{ marginTop: '22px' }}>What we are choosing not to do</h2>
    <div class="panel">
      <div class="alert"><${Status} kind="stop" label="Reject" /><div><div class="what">Scaling cold outreach volume</div><div class="why">${B.cold_attempts} cold approaches produced ${B.cold_confirmed} confirmed partnerships. ${fu.followup_attempts} of them were follow-ups, which drew ${fu.followup_replies} replies. Cold channels stay only as a feeder for the self-serve menu.</div></div><span></span></div>
      <div class="alert"><${Status} kind="stop" label="Reject" /><div><div class="what">Hunting one title sponsor</div><div class="why">The largest confirmed deal on record is ${inr(maxDeal, { compact: false })}. Nothing in the data shows a much larger deal is sellable, and a long approval cycle fails the test that matters: cash before the fest. Revisit only with a warm route to the decision-maker before T-60.</div></div><span></span></div>
      <div class="alert"><${Status} kind="change" label="Cap" /><div><div class="what">Counting in-kind deals toward the target</div><div class="why">${snap.value.confirmed_in_kind_count} in-kind partnerships carry ${inr(snap.value.confirmed_in_kind_inr)} of reported value that can never be banked. Keep them where they cut real costs; leave them out of the cash target.</div></div><span></span></div>
    </div>
  </section>`;
}

const ASSUME = [
  ['win_prob_prospecting', 'Chance to win: prospecting', 0.01], ['win_prob_contacted', 'Chance to win: contacted', 0.01], ['win_prob_proposal_sent', 'Chance to win: proposal sent', 0.01], ['win_prob_negotiating', 'Chance to win: negotiating', 0.01],
  ['fresh_days', 'Days before an open deal goes stale', 1], ['stale_multiplier', 'Share of its chance a stale deal keeps', 0.01], ['signing_cutoff_days', 'Last signing day, days before the fest', 1], ['runrate_window_days', 'Window for the new-opportunity rate, days', 1],
  ['advance_share', 'Share of value paid on signing', 0.05], ['payment_lag_days', 'Days to pay for everyone else', 1], ['slippage', 'Share of due cash that misses the date', 0.01],
];

function Projection() {
  const { store, proj, snap } = useApp();
  const A = proj.assumptions;
  return html`<section>
    <p class="lede">Where this season lands if nothing changes, on the selected date. It adds confirmed partnerships, a weighted share of open deals, and new opportunities at the recent rate. Once a campaign has at least ${snap.rules.min_mature_opps} finished deals, its own win rate replaces the default odds.</p>
    <div class="band" style=${{ marginBottom: '14px' }}>
      <div class="tile"><div class="label">Projected confirmed partnerships</div><div class="value num">${num(proj.projected_confirmed_partnerships, 1)}${proj.goal_confirmed_partnerships != null && html`<small>of ${proj.goal_confirmed_partnerships}</small>`}</div><div class="sub">${proj.confirmed_now} confirmed + ${num(proj.expected_from_open_pipeline, 1)} open + ${num(proj.expected_from_new_opportunities, 1)} new</div></div>
      <div class="tile"><div class="label">Selling days left</div><div class="value num">${proj.selling_days_left}</div><div class="sub">${num(proj.new_opportunities_per_week, 1)} new opportunities a week lately</div></div>
      <div class="tile"><div class="label">Projected reported value</div><div class="value num">${inr(proj.projected_confirmed_value_inr)}</div><div class="sub">${inr(proj.projected_cash_type_value_inr)} of it cash-type</div></div>
      <div class="tile"><div class="label">Cash collectible before the fest <${Prov} kind="assume" /></div><div class="value num">${inr(proj.cash_collectible_before_event_inr)}</div><div class="sub">With ${pct(A.advance_share)} paid on signing and the rest ${A.payment_lag_days} days after confirmation. Received so far: ${snap.cash.has_records ? inr(proj.cash_received_inr) : 'not recorded'}.</div></div>
    </div>
    <div class="grid-2">
      <div class="panel pad"><h3 style=${{ marginBottom: '10px' }}>Assumptions <${Prov} kind="assume" /></h3>
        <div class="form-grid">${ASSUME.map(([k, label, step]) => html`<${Field} label=${label}><${NumInput} cls="input num" width=${120} value=${A[k]} step=${step} min="0" label=${label} onCommit=${(v) => v != null && store.setAssumptions({ [k]: v })} /><//>`)}</div>
        <div class="row" style=${{ marginTop: '12px' }}>
          <label class="row small"><input type="checkbox" checked=${!!A.use_observed_win_rates} onChange=${(e) => store.setAssumptions({ use_observed_win_rates: e.target.checked })} /> Use each campaign's observed win rate once it has enough finished deals</label>
          <button class="btn sm" onClick=${() => store.setAssumptions({ ...DEFAULT_ASSUMPTIONS })}>Restore defaults</button>
        </div>
        <p class="small muted" style=${{ marginTop: '8px' }}>New opportunities are weighted by: ${proj.win_rate_basis}.</p>
      </div>
      <div class="table-wrap" style=${{ maxHeight: '420px' }}><table class="t"><thead><tr><th>Open deal</th><th>Stage</th><th class="right">Idle</th><th class="right">Chance</th><th class="right">Proposed</th><th>Basis</th></tr></thead>
        <tbody>${proj.pipeline_detail.length ? proj.pipeline_detail.map((o) => html`<tr><td>${o.brand_name}</td><td class="small">${titleCase(o.stage)}</td><td class="right num">${o.idle_days}d${o.stale ? html` <span class="chip warn">stale</span>` : ''}</td><td class="right num">${pct(o.win_probability)}</td><td class="right num">${inr(o.proposed_value_inr)}</td><td class="small faint">${o.basis}</td></tr>`) : html`<tr><td colspan="6" class="muted">No open deals on this date.</td></tr>`}</tbody></table></div>
    </div>
  </section>`;
}

export function Plan() {
  const { tab, setTab } = useApp();
  const view = tab || 'bets';
  return html`<div class="page" data-page="plan">
    <h1>Plan</h1>
    <p class="lede">The next edition's target and the five bets behind it, kept as running numbers. Change an input and everything downstream recalculates.</p>
    <div class="tabs" role="tablist">
      ${[['bets', 'Five bets'], ['model', 'Target model'], ['projection', "This season's projection"]].map(([k, l]) => html`<button role="tab" aria-selected=${view === k} onClick=${() => setTab(k)}>${l}</button>`)}
    </div>
    ${view === 'model' && html`<${TargetModel} />`}
    ${view === 'bets' && html`<${Bets} />`}
    ${view === 'projection' && html`<${Projection} />`}
  </div>`;
}
