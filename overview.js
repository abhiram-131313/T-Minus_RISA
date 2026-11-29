// overview.js — Measure: targets vs actuals, the path from prospect to cash, pace, and what needs attention.
import { html, useState, useMemo, useApp, inr, pct, num, Meter, Prov, Status, fmtDate, today } from './kit.js';
import { LineVsGoal, StepBars, SegBar } from './charts.js';
import { stageConversion, addDays } from '../engine.js';

/** Turn rule results into a short list of things to act on. Each carries a ready-made task. */
export function buildAlerts(snap, proj) {
  const out = [];
  const due = (n) => addDays(today(), n);
  for (const c of snap.campaigns) {
    if (c.rule_status === 'stop' && c.status_decision !== 'stop') {
      const lag = c.indicators.find((i) => i.key === 'mature_win_rate');
      const why = c.rule_basis === 'lagging'
        ? `${Math.round((lag.value || 0) * lag.n)} of ${lag.n} opportunities ${snap.rules.mature_days}+ days old were won. ${c.positive_replies} positive replies from ${c.first_attempts} first approaches.`
        : `${c.first_attempts} first approaches: ${pct(c.positive_rate_first)} positive replies, ${pct(c.meeting_rate)} of brands reached a meeting.`;
      out.push({ key: `stop-${c.sponsor_campaign_id}`, kind: 'stop', what: `${c.campaign_name}: the rule says stop`, why,
        ask: `Why does the rule say stop for ${c.campaign_name}, and what should we do with its open opportunities?`,
        task: { title: `Decide whether to stop ${c.campaign_name} and reassign its open opportunities`, owner_id: c.owner_id, due_date: due(3), priority: 'high', linked_type: 'campaign', linked_id: c.sponsor_campaign_id, rationale: why } });
    }
  }
  const d = snap.diagnostics;
  if (d.stalled_opportunities.length) {
    const why = `${inr(d.stalled_value_inr)} proposed is sitting in deals with no stage change for more than ${snap.rules.stall_days} days.`;
    out.push({ key: 'stalled', kind: 'change', what: `${d.stalled_opportunities.length} open opportunities have stalled`, why,
      ask: 'Which stalled opportunities are worth rescuing first, and who owns them?',
      task: { title: `Review the ${d.stalled_opportunities.length} stalled opportunities: move each forward or close it`, owner_id: d.stalled_opportunities[0].owner_id, due_date: due(5), priority: 'high', linked_type: 'bet', linked_id: 'B2', rationale: why } });
  }
  if (d.unworked_qualified_brands.length) {
    const why = `These brands were qualified at least ${snap.rules.unworked_days} days ago and nobody has opened an opportunity for them.`;
    out.push({ key: 'unworked', kind: 'change', what: `${d.unworked_qualified_brands.length} qualified brands have no opportunity`, why,
      ask: 'List the qualified brands with no opportunity, by source campaign, and say which to open first.',
      task: { title: `Open opportunities for the ${d.unworked_qualified_brands.length} qualified brands that have none`, owner_id: d.unworked_qualified_brands[0].owner_id, due_date: due(3), priority: 'high', linked_type: 'bet', linked_id: 'B2', rationale: why } });
  }
  if (d.followup_attempts >= 20 && d.followup_replies / d.followup_attempts < 0.02) {
    const why = `${d.followup_attempts} follow-up approaches have drawn ${d.followup_replies} replies. Every reply so far came on a first approach.`;
    out.push({ key: 'followups', kind: 'stop', what: 'Follow-up messages are not getting replies', why,
      ask: 'How many replies did second and third attempts get in each campaign?',
      task: { title: 'Stop sending follow-ups 2 and 3 in their current form', owner_id: null, due_date: due(2), priority: 'medium', linked_type: 'campaign', linked_id: 'SC01', rationale: why } });
  }
  if (snap.value.confirmed_cash_type_count > 0 && !snap.cash.has_records) {
    const why = `${snap.value.confirmed_cash_type_count} cash-type partners are confirmed (${inr(snap.value.confirmed_cash_type_inr)} reported) and the ledger is empty, so cash in the bank is unknown.`;
    out.push({ key: 'cash', kind: 'change', what: 'No receipts are logged for confirmed partners', why,
      ask: 'How much cash have we collected so far?',
      task: { title: 'Log invoices and receipts for every confirmed cash-type partner', owner_id: null, due_date: due(4), priority: 'high', linked_type: 'bet', linked_id: 'B1', rationale: why } });
  } else if (snap.cash.outstanding_inr > 0) {
    out.push({ key: 'outstanding', kind: 'change', what: `${inr(snap.cash.outstanding_inr)} invoiced and not yet received`, why: `${snap.cash.invoices} invoices and ${snap.cash.receipts} receipts are in the ledger.`,
      ask: 'Which partners have outstanding invoices?', task: { title: 'Chase outstanding invoices', owner_id: null, due_date: due(3), priority: 'high', linked_type: 'bet', linked_id: 'B1', rationale: `${inr(snap.cash.outstanding_inr)} outstanding.` } });
  }
  if (snap.target && snap.target.confirmed_gap > 0 && proj && proj.projected_confirmed_partnerships < snap.target.confirmed_partnerships_goal - 0.5) {
    out.push({ key: 'gap', kind: 'change', what: `Projected to finish ${num(snap.target.confirmed_partnerships_goal - proj.projected_confirmed_partnerships, 1)} partnerships short of the goal`,
      why: `${snap.target.confirmed_partnerships_actual} confirmed against a goal of ${snap.target.confirmed_partnerships_goal}; the projection reaches ${num(proj.projected_confirmed_partnerships, 1)} with ${proj.selling_days_left} selling days left. The projection rests on assumptions.`,
      ask: 'What would it take to close the gap to the confirmed-partnerships goal?', task: null });
  }
  for (const c of snap.campaigns) {
    if (c.rule_status === 'scale' && c.status_decision !== 'scale') {
      const lag = c.indicators.find((i) => i.key === 'mature_win_rate');
      out.push({ key: `scale-${c.sponsor_campaign_id}`, kind: 'scale', what: `${c.campaign_name}: the rule says scale`, why: `${Math.round((lag.value || 0) * lag.n)} of ${lag.n} opportunities ${snap.rules.mature_days}+ days old were won; ${inr(c.confirmed_value_inr)} reported value.`,
        ask: `What would it take to double ${c.campaign_name}?`,
        task: { title: `Plan how to add volume to ${c.campaign_name}`, owner_id: c.owner_id, due_date: due(5), priority: 'medium', linked_type: 'campaign', linked_id: c.sponsor_campaign_id, rationale: 'Rule status: scale.' } });
    }
  }
  return out;
}

export function Overview() {
  const { store, state, snap, proj, tl, asOf, go, askCopilot, toast } = useApp();
  const [detail, setDetail] = useState(false);
  const [made, setMade] = useState({});
  const t = snap.target;
  const v = snap.value;
  const f = snap.funnel;
  const upto = asOf === 'latest' ? tl.length - 1 : Math.max(0, tl.findIndex((r) => r.date === asOf));
  const alerts = useMemo(() => buildAlerts(snap, proj), [snap, proj]);
  const conv = useMemo(() => stageConversion(snap), [snap]);
  const diff = useMemo(() => store.diffFromOriginal(), [store.version]);
  const dupes = Object.entries(state.dq || {}).filter(([, r]) => r.duplicate_rows_removed);
  const r = (a, b) => (b > 0 ? `${pct(a / b)} of previous step` : '');

  const path = [
    { label: 'Prospects: brands researched', n: f.brands_researched, group: 'brand' },
    { label: 'Conversations: brands met', n: f.brands_meeting_held, note: r(f.brands_meeting_held, f.brands_researched), group: 'brand' },
    { label: 'Proposals sent', n: f.opportunities_reached_proposal, note: 'opportunities, not brands', group: 'opp' },
    { label: 'Signed: confirmed partnerships', n: f.confirmed_partnerships_now, note: r(f.confirmed_partnerships_now, f.opportunities_reached_proposal), group: 'opp' },
  ];
  const groups = { brand: { name: 'Counted in brands', color: 'var(--series-1)' }, opp: { name: 'Counted in opportunities', color: 'var(--series-2)' } };
  const detailed = conv.steps.map((s, i) => ({ label: s.label, n: s.n, note: i && s.from_previous != null && s.label !== 'Opportunities created' ? `${pct(s.from_previous)} of previous step` : (s.label === 'Opportunities created' ? 'a brand can have several' : ''), group: i < 5 ? 'brand' : 'opp' }));

  const makeTask = (a) => {
    store.addTask({ ...a.task, source: 'rule' });
    setMade({ ...made, [a.key]: true });
    toast('Task added to the board');
  };

  return html`<div class="page" data-page="overview">
    <section>
      <h1>${snap.event.name}: sponsorship</h1>
      <p class="lede">Every figure below is as of the date on the ruler. Reported partnership value comes from the dataset; cash exists only where the team has logged a receipt.</p>
      <div class="band" data-testid="kpis">
        <div class="tile">
          <div class="label">Qualified brands <${Prov} kind="source" text="Dataset" /></div>
          <div class="value num" data-testid="kpi-qualified">${snap.qualification.qualified}${t && html`<small>of ${t.qualified_brands_goal}</small>`}</div>
          ${t && html`<${Meter} goal value=${snap.qualification.qualified} max=${t.qualified_brands_goal} />`}
          <div class="sub" style=${{ marginTop: '6px' }}>${t ? (t.qualified_gap > 0 ? `${t.qualified_gap} to go on the ${t.version.toLowerCase()}` : `${-t.qualified_gap} over the ${t.version.toLowerCase()}`) : 'No target in force on this date'}</div>
        </div>
        <div class="tile">
          <div class="label">Confirmed partnerships <${Prov} kind="source" text="Dataset" /></div>
          <div class="value num" data-testid="kpi-confirmed">${f.confirmed_partnerships_now}${t && html`<small>of ${t.confirmed_partnerships_goal}</small>`}</div>
          ${t && html`<${Meter} goal value=${f.confirmed_partnerships_now} max=${t.confirmed_partnerships_goal} />`}
          <div class="sub" style=${{ marginTop: '6px' }}>${t ? (t.confirmed_gap > 0 ? `${t.confirmed_gap} to go` : 'Goal met') : ''}${f.opportunities_ever_confirmed > f.confirmed_partnerships_now ? `. ${f.opportunities_ever_confirmed - f.confirmed_partnerships_now} confirmed earlier, since withdrawn` : ''}</div>
        </div>
        <div class="tile">
          <div class="label">Reported partnership value <${Prov} kind="source" text="Dataset" /></div>
          <div class="value num" data-testid="kpi-value">${inr(v.confirmed_value_inr)}</div>
          <${SegBar} parts=${[{ name: 'Cash-type', value: v.confirmed_cash_type_inr, text: inr(v.confirmed_cash_type_inr), color: 'var(--series-1)' }, { name: 'In kind', value: v.confirmed_in_kind_inr, text: inr(v.confirmed_in_kind_inr), color: 'var(--deemph)' }]} />
          <div class="sub" style=${{ marginTop: '6px' }}>${inr(v.confirmed_cash_type_inr)} cash-type from ${v.confirmed_cash_type_count}, ${inr(v.confirmed_in_kind_inr)} in kind from ${v.confirmed_in_kind_count}. Reported, not banked.</div>
        </div>
        <div class="tile">
          <div class="label">Cash in the bank <${Prov} kind="app" text="Team ledger" /></div>
          ${snap.cash.has_records ? html`<div class="value num" data-testid="kpi-cash">${inr(snap.cash.received_inr)}<small>of ${inr(v.confirmed_cash_type_inr)}</small></div>
            <${Meter} value=${snap.cash.received_inr} max=${v.confirmed_cash_type_inr || 1} />
            <div class="sub" style=${{ marginTop: '6px' }}>${snap.cash.receipts} receipts. ${inr(snap.cash.outstanding_inr)} invoiced and outstanding.</div>`
          : html`<div class="value" data-testid="kpi-cash" style=${{ fontSize: '19px', paddingTop: '6px' }}>Not recorded</div>
            <div class="sub">The dataset has no receipts, so this is unknown rather than zero. <button class="btn quiet sm" onClick=${() => go('pipeline', 'collections')}>Log receipts</button></div>`}
        </div>
        <div class="tile">
          <div class="label">Projected at the fest <${Prov} kind="assume" /></div>
          <div class="value num" data-testid="kpi-projected">${num(proj.projected_confirmed_partnerships, 1)}${t && html`<small>of ${t.confirmed_partnerships_goal}</small>`}</div>
          ${t && html`<${Meter} goal value=${proj.projected_confirmed_partnerships} max=${t.confirmed_partnerships_goal} />`}
          <div class="sub" style=${{ marginTop: '6px' }}>${f.confirmed_partnerships_now} now, ${num(proj.expected_from_open_pipeline, 1)} from open deals, ${num(proj.expected_from_new_opportunities, 1)} from new ones. ${proj.selling_days_left} selling days left. <button class="btn quiet sm" onClick=${() => go('plan', 'projection')}>Assumptions</button></div>
        </div>
      </div>
    </section>

    <section>
      <div class="spread"><h2>From prospect to cash</h2><button class="btn quiet sm" onClick=${() => setDetail(!detail)} aria-pressed=${detail}>${detail ? 'Show the five steps' : 'Show every step'}</button></div>
      <div class="panel pad">
        <${StepBars} steps=${detail ? detailed : path} groups=${groups} />
        <div class="row wrap" style=${{ marginTop: '12px', paddingTop: '12px', borderTop: '1px solid var(--line)', gap: '18px' }}>
          <div><span class="muted small">Signed, cash-type</span><br /><b class="num">${inr(v.confirmed_cash_type_inr)}</b></div>
          <div class="grow" style=${{ maxWidth: '360px' }}>
            <span class="muted small">Banked before the fest</span>
            ${snap.cash.has_records ? html`<${Meter} value=${snap.cash.received_inr} max=${v.confirmed_cash_type_inr || 1} title=${`${inr(snap.cash.received_inr)} received of ${inr(v.confirmed_cash_type_inr)}`} />` : html`<div class="meter" style=${{ background: 'repeating-linear-gradient(135deg, #e9ecf2 0 6px, #f7f8fb 6px 12px)' }} role="img" aria-label="Not recorded"></div>`}
          </div>
          <div><b class="num">${snap.cash.has_records ? inr(snap.cash.received_inr) : 'Not recorded'}</b></div>
          ${conv.biggest_drop && html`<div class="muted small" style=${{ marginLeft: 'auto' }}>Biggest drop between steps: <b>${conv.biggest_drop.label.toLowerCase()}</b>, ${pct(conv.biggest_drop.from_previous)} of the step before.</div>`}
        </div>
      </div>
    </section>

    <section>
      <h2>Pace against the goal in force</h2>
      <div class="grid-3">
        <${LineVsGoal} title="Qualified brands" rows=${tl} valueKey="qualified_brands" goalKey="qualified_goal" uptoIndex=${upto} eventDate=${String(snap.event.starts_at || '').slice(0, 10)} />
        <${LineVsGoal} title="Confirmed partnerships" rows=${tl} valueKey="confirmed_partnerships" goalKey="confirmed_goal" uptoIndex=${upto} eventDate=${String(snap.event.starts_at || '').slice(0, 10)} />
        <${LineVsGoal} title="Value reported and cash banked" rows=${tl} valueKey="confirmed_cash_type_inr" uptoIndex=${upto} format=${(x) => inr(x)} actualName="Cash-type value reported" second=${{ key: 'cash_received_inr', name: 'Cash banked (ledger)' }} eventDate=${String(snap.event.starts_at || '').slice(0, 10)} />
      </div>
    </section>

    <section>
      <h2>Needs attention</h2>
      <div class="panel" data-testid="alerts">
        ${alerts.length === 0 && html`<div class="alert"><span></span><div class="muted">Nothing is flagged on this date.</div><span></span></div>`}
        ${alerts.map((a) => html`<div class="alert">
          <${Status} kind=${a.kind} label=${a.kind === 'scale' ? 'Scale' : a.kind === 'stop' ? 'Stop' : 'Act'} />
          <div><div class="what">${a.what}</div><div class="why">${a.why}</div></div>
          <div class="row">
            <button class="btn sm" onClick=${() => askCopilot(a.ask)}>Ask copilot</button>
            ${a.task && html`<button class="btn sm" disabled=${made[a.key]} onClick=${() => makeTask(a)}>${made[a.key] ? 'Task added' : 'Add task'}</button>`}
          </div>
        </div>`)}
      </div>
    </section>

    <section>
      <h2>About these numbers</h2>
      <div class="note" data-testid="data-notes">
        Loaded from <b>${state.ref.source_file}</b>.
        ${dupes.length ? html` Import retries removed: ${dupes.map(([name, rep], i) => html`${i ? '; ' : ''}${rep.duplicate_rows_removed} in ${name.replace(/_/g, ' ')} (${rep.duplicate_ids.join(', ')})`)}.` : ' No duplicate IDs found.'}
        ${' '}History tables are read as full-state versions: the latest version on or before the selected date counts.
        ${diff.length ? html` <b>This workspace differs from the original dataset</b>: ${diff.map((x, i) => html`${i ? '; ' : ''}${x.table.replace(/_/g, ' ')} +${x.rows_added} / −${x.rows_removed} / ${x.rows_changed} changed`)}.` : ' Source tables match the original dataset.'}
        ${' '}<button class="btn quiet sm" onClick=${() => go('data')}>Open data</button>
      </div>
    </section>
  </div>`;
}
