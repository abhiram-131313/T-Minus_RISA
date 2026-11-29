// campaigns.js — Diagnose: which sources work, where each one breaks, and what changed between two dates.
import { html, useState, useMemo, useApp, inr, pct, num, Status, Prov, InlineBar, Modal, Field, OwnerSelect, NumInput, TextInput, Caret, fmtDate, fmtShort, titleCase, today } from './kit.js';
import { compareDates, addDays, DEFAULT_RULES } from '../engine.js';

const RULE_FIELDS = [
  ['min_first_attempts', 'Minimum first approaches before judging', 1],
  ['positive_rate_scale', 'Positive-reply rate to scale', 0.05],
  ['positive_rate_stop', 'Positive-reply rate below which to stop', 0.05],
  ['meeting_rate_scale', 'Meeting rate to scale', 0.05],
  ['meeting_rate_stop', 'Meeting rate below which to stop', 0.05],
  ['min_mature_opps', 'Minimum mature opportunities before judging', 1],
  ['mature_days', 'Days before an opportunity counts as mature', 1],
  ['win_rate_scale', 'Win rate to scale', 0.05],
  ['win_rate_stop', 'Win rate below which to stop', 0.05],
  ['stall_days', 'Days idle before a deal is stalled', 1],
  ['unworked_days', 'Days qualified before a brand is unworked', 1],
];

function CampaignDetail({ c }) {
  const { snap, store, askCopilot, toast } = useApp();
  const fu = snap.followups.filter((x) => x.sponsor_campaign_id === c.sponsor_campaign_id);
  return html`<div class="grid-2">
    <div>
      <h3 style=${{ marginBottom: '8px' }}>Why the rule says "${c.rule_status === 'scale_test' ? 'promising, unproven' : c.rule_status.replace('_', ' ')}"</h3>
      <table class="t"><thead><tr><th>Signal</th><th class="right">Now</th><th class="right">Sample</th><th>Scale at</th><th>Stop below</th><th>Reads as</th></tr></thead>
        <tbody>${c.indicators.map((i) => html`<tr><td>${i.label} <span class="faint small">(${i.kind})</span></td><td class="right num">${pct(i.value)}</td><td class="right num">${i.n}${i.n < i.min_n ? html` <span class="faint small">(needs ${i.min_n})</span>` : ''}</td><td class="num">${pct(i.scale_at)}</td><td class="num">${pct(i.stop_below)}</td><td><${Status} kind=${i.verdict} /></td></tr>`)}</tbody></table>
      <p class="small muted" style=${{ marginTop: '8px' }}>${c.rule_basis === 'lagging' ? 'Closed-deal evidence exists, so the win rate decides.' : c.rule_basis === 'leading' ? 'No closed-deal evidence yet, so reply and meeting rates decide, and "scale" is shown as promising only.' : 'Too few approaches and finished deals to judge.'} Campaign links are observational: a source that closes more deals may also be reaching brands that were readier to buy.</p>
    </div>
    <div>
      <h3 style=${{ marginBottom: '8px' }}>Replies by attempt number</h3>
      ${fu.length ? html`<table class="t"><thead><tr><th>Attempt to the same contact</th><th class="right">Approaches</th><th class="right">Replies</th><th class="right">Positive</th></tr></thead>
        <tbody>${fu.map((x) => html`<tr><td>${x.seq_no === 1 ? 'First approach' : `Follow-up ${x.seq_no - 1}`}</td><td class="right num">${x.attempts}</td><td class="right num">${x.replies}</td><td class="right num">${x.positive_replies}</td></tr>`)}</tbody></table>` : html`<p class="muted small">No approaches recorded on this date.</p>`}
      <dl class="kv" style=${{ marginTop: '12px' }}>
        <dt>Running</dt><dd><select class="select sm" value=${c.run_state || 'active'} aria-label=${`Run state for ${c.campaign_name}`} onChange=${(e) => store.setCampaignPlan(c.sponsor_campaign_id, { run_state: e.target.value })}><option value="active">Active</option><option value="paused">Paused</option><option value="stopped">Stopped</option></select></dd>
        <dt>Open pipeline</dt><dd class="num">${inr(c.open_pipeline_inr)} proposed in ${c.opps_open} open opportunities${c.opps_open_stalled ? `, ${c.opps_open_stalled} stalled` : ''}; ${c.opps_lost} lost, ${c.opps_withdrawn} withdrawn</dd>
        <dt>Objective</dt><dd>${c.objective || '—'}</dd>
        <dt>Audience</dt><dd>${c.audience || '—'}</dd>
        <dt>Planned window</dt><dd>${fmtDate(c.planned_start_at)} to ${fmtDate(c.planned_end_at)} <span class="faint small">(a plan, not a result)</span></dd>
        <dt>Decision note</dt><dd><${TextInput} value=${c.decision_note || ''} cls="input sm" width=${300} placeholder="Why the team decided this" label="Decision note" onCommit=${(v) => store.setCampaignPlan(c.sponsor_campaign_id, { decision_note: v })} /></dd>
      </dl>
      <div class="row" style=${{ marginTop: '12px' }}>
        <button class="btn sm" onClick=${() => askCopilot(`Diagnose ${c.campaign_name}: where does it lose brands, and should we scale, change or stop it?`)}>Ask copilot</button>
        <button class="btn sm" onClick=${() => { store.addTask({ title: `Review ${c.campaign_name}: rule says ${c.rule_status.replace('_', ' ')}`, owner_id: c.owner_id, due_date: addDays(today(), 4), priority: 'medium', linked_type: 'campaign', linked_id: c.sponsor_campaign_id, rationale: `${c.confirmed_partnerships} confirmed from ${c.opportunities} opportunities; ${pct(c.positive_rate_first)} positive replies on ${c.first_attempts} first approaches.`, source: 'rule' }); toast('Task added to the board'); }}>Add task</button>
      </div>
    </div>
  </div>`;
}

function AddCampaign({ onClose }) {
  const { store, state, toast } = useApp();
  const [f, setF] = useState({ campaign_name: '', channel: 'introduction', objective: '', audience: '', owner_id: state.ref.team[0]?.owner_id || null, planned_start_at: today(), planned_end_at: '' });
  const set = (k) => (e) => setF({ ...f, [k]: e && e.target ? e.target.value : e });
  const save = () => {
    if (!f.campaign_name.trim()) return;
    store.addCampaign({ ...f, planned_start_at: f.planned_start_at ? `${f.planned_start_at}T09:00:00+05:30` : null, planned_end_at: f.planned_end_at ? `${f.planned_end_at}T18:00:00+05:30` : null });
    toast('Campaign created'); onClose();
  };
  return html`<${Modal} title="New campaign" sub="It appears in the table straight away; its metrics fill in as interactions and opportunities are recorded against it." onClose=${onClose}>
    <div class="form-grid">
      <${Field} label="Name"><input class="input" value=${f.campaign_name} onInput=${set('campaign_name')} /><//>
      <${Field} label="Channel"><select class="select" value=${f.channel} onChange=${set('channel')}>${['introduction', 'web_inbound', 'email', 'linkedin'].map((c) => html`<option value=${c}>${titleCase(c)}</option>`)}</select><//>
      <${Field} label="Owner"><${OwnerSelect} value=${f.owner_id} onChange=${set('owner_id')} team=${state.ref.team} /><//>
      <${Field} label="Planned start"><input class="input" type="date" value=${f.planned_start_at} onInput=${set('planned_start_at')} /><//>
      <${Field} label="Planned end"><input class="input" type="date" value=${f.planned_end_at} onInput=${set('planned_end_at')} /><//>
    </div>
    <div class="stack" style=${{ marginTop: '12px' }}>
      <${Field} label="Objective"><input class="input" value=${f.objective} onInput=${set('objective')} /><//>
      <${Field} label="Audience"><input class="input" value=${f.audience} onInput=${set('audience')} /><//>
    </div>
    <div class="actions"><button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" onClick=${save} disabled=${!f.campaign_name.trim()}>Create campaign</button></div>
  <//>`;
}

function WhatChanged() {
  const { state, snap, asOf } = useApp();
  // Default window: the two weeks up to the selected date. Once the fest is over, the two weeks before it.
  const festEve = snap.event.starts_at ? addDays(String(snap.event.starts_at).slice(0, 10), -1) : null;
  const seasonOver = asOf === 'latest' && festEve && snap.horizon_date > festEve;
  const end = seasonOver ? festEve : (asOf === 'latest' ? snap.horizon_date : asOf);
  const [from, setFrom] = useState(addDays(end, -14));
  const [to, setTo] = useState(seasonOver ? festEve : (asOf === 'latest' ? 'latest' : asOf));
  const cmp = useMemo(() => compareDates(state.tables, state.app, from, to || 'latest'), [state, from, to]);
  const sign = (n, money) => (n === 0 ? html`<span class="faint">0</span>` : `${n > 0 ? '+' : '−'}${money ? inr(Math.abs(n)) : num(Math.abs(n))}`);
  const moves = cmp.opportunity_moves;
  return html`<section>
    <h2>What changed between two dates</h2>
    <div class="row wrap" style=${{ marginBottom: '10px' }}>
      <label class="row small muted">From <input class="input sm" type="date" value=${from} onChange=${(e) => setFrom(e.target.value)} /></label>
      <label class="row small muted">To <input class="input sm" type="date" value=${to === 'latest' ? '' : to} onChange=${(e) => setTo(e.target.value || 'latest')} /></label>
      <span class="small muted">${to === 'latest' ? 'To: latest' : ''}</span>
    </div>
    <div class="band" style=${{ marginBottom: '12px' }}>
      ${[['Qualified brands', cmp.overall.qualified_brands], ['Confirmed partnerships', cmp.overall.confirmed_partnerships], ['Reported value', cmp.overall.confirmed_value_inr, true], ['Open pipeline', cmp.overall.open_pipeline_inr, true], ['Meetings held', cmp.overall.meetings_held]].map(([l, n, money]) => html`<div class="tile"><div class="label">${l}</div><div class="value num" style=${{ fontSize: '20px' }}>${sign(n, money)}</div></div>`)}
    </div>
    <div class="grid-2">
      <div class="table-wrap"><table class="t"><thead><tr><th>Campaign</th><th class="right">Approaches</th><th class="right">Meetings</th><th class="right">Qualified</th><th class="right">Opportunities</th><th class="right">Confirmed</th><th class="right">Value</th></tr></thead>
        <tbody>${cmp.by_campaign.map((c) => html`<tr><td>${c.campaign_name}</td><td class="right num">${sign(c.attempts)}</td><td class="right num">${sign(c.meetings_held)}</td><td class="right num">${sign(c.qualified_brands)}</td><td class="right num">${sign(c.opportunities)}</td><td class="right num">${sign(c.confirmed_partnerships)}</td><td class="right num">${sign(c.confirmed_value_inr, true)}</td></tr>`)}</tbody></table></div>
      <div class="table-wrap" style=${{ maxHeight: '300px' }}><table class="t"><thead><tr><th>Opportunity moves (${moves.length})</th><th>From</th><th>To</th><th class="right">Value</th></tr></thead>
        <tbody>${moves.length ? moves.map((m) => html`<tr><td>${m.brand_name} <span class="faint small">${m.campaign}</span></td><td>${titleCase(m.from)}</td><td>${titleCase(m.to)}</td><td class="right num">${inr(m.value_inr)}</td></tr>`) : html`<tr><td colspan="4" class="muted">No opportunity changed stage in this window.</td></tr>`}</tbody></table></div>
    </div>
  </section>`;
}

export function Campaigns() {
  const { store, state, snap } = useApp();
  const [open, setOpen] = useState({});
  const [adding, setAdding] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const cs = snap.campaigns;
  const maxValue = Math.max(1, ...cs.map((c) => c.confirmed_value_inr));
  const hasSpend = cs.some((c) => c.spend_to_date_inr != null);

  return html`<div class="page" data-page="campaigns">
    <section>
      <div class="spread"><h1>Campaigns</h1><button class="btn primary" onClick=${() => setAdding(true)}>New campaign</button></div>
      <p class="lede">Activity is counted by the campaign on each interaction; opportunities, partnerships and value by the campaign that originated the opportunity. The rule column is computed from the thresholds below; the decision column is the team's call.</p>
      <div class="table-wrap" data-testid="campaign-table">
        <table class="t">
          <thead><tr><th></th><th>Campaign</th><th class="right">First approaches</th><th>Positive replies</th><th>Brands to meeting</th><th class="right">Qualified</th><th class="right">Opps</th><th class="right">Confirmed</th><th>Reported value</th><th>Rule says</th><th>Team decision</th><th class="right">Budget ₹</th><th class="right">Spent ₹</th>${hasSpend && html`<th class="right">₹ per meeting</th>`}</tr></thead>
          <tbody>
            ${cs.map((c) => html`
              <tr data-campaign=${c.sponsor_campaign_id}>
                <td><button class="expander" aria-expanded=${!!open[c.sponsor_campaign_id]} aria-label=${`Details for ${c.campaign_name}`} onClick=${() => setOpen({ ...open, [c.sponsor_campaign_id]: !open[c.sponsor_campaign_id] })}><${Caret} open=${open[c.sponsor_campaign_id]} /></button></td>
                <td style=${{ minWidth: '210px' }}><b>${c.campaign_name}</b>${c.run_state && c.run_state !== 'active' ? html` <span class="chip warn">${titleCase(c.run_state)}</span>` : ''}<br /><span class="faint small">${c.sponsor_campaign_id}, ${titleCase(c.channel || '')}, ${c.owner_name || 'no owner'}</span></td>
                <td class="right num">${c.first_attempts}${c.followup_attempts ? html`<br /><span class="faint small nowrap">+${c.followup_attempts} follow-ups</span>` : ''}</td>
                <td style=${{ minWidth: '120px' }}><${InlineBar} value=${c.positive_rate_first} text=${pct(c.positive_rate_first)} n=${c.first_attempts} /></td>
                <td style=${{ minWidth: '120px' }}><${InlineBar} value=${c.meeting_rate} text=${pct(c.meeting_rate)} n=${c.brands_touched} /></td>
                <td class="right num">${c.qualified_brands}${c.qualified_without_opportunity ? html`<br /><span class="faint small nowrap">${c.qualified_without_opportunity} with no opp</span>` : ''}</td>
                <td class="right num">${c.opportunities}${c.opps_open_stalled ? html`<br /><span class="faint small nowrap">${c.opps_open_stalled} stalled</span>` : ''}</td>
                <td class="right num"><b>${c.confirmed_partnerships}</b></td>
                <td style=${{ minWidth: '130px' }}><${InlineBar} value=${c.confirmed_value_inr} max=${maxValue} text=${inr(c.confirmed_value_inr)} /></td>
                <td><${Status} kind=${c.rule_status} /></td>
                <td><select class="select sm" value=${c.status_decision || ''} aria-label=${`Team decision for ${c.campaign_name}`} onChange=${(e) => store.setCampaignPlan(c.sponsor_campaign_id, { decision: e.target.value || null })}>
                  <option value="">Not decided</option><option value="scale">Scale</option><option value="change">Change</option><option value="stop">Stop</option><option value="hold">Hold</option></select></td>
                <td class="right"><${NumInput} value=${c.budget_planned_inr} width=${76} label=${`Planned budget for ${c.campaign_name}`} placeholder="—" onCommit=${(v) => store.setCampaignPlan(c.sponsor_campaign_id, { budget_planned_inr: v })} /></td>
                <td class="right"><${NumInput} value=${c.spend_to_date_inr} width=${76} label=${`Spend to date for ${c.campaign_name}`} placeholder="—" onCommit=${(v) => store.setCampaignPlan(c.sponsor_campaign_id, { spend_to_date_inr: v })} /></td>
                ${hasSpend && html`<td class="right num">${c.cost_per_meeting_inr == null ? '—' : inr(c.cost_per_meeting_inr, { compact: false })}</td>`}
              </tr>
              ${open[c.sponsor_campaign_id] && html`<tr><td class="detail" colspan=${hasSpend ? 14 : 13}><${CampaignDetail} c=${c} /></td></tr>`}`)}
          </tbody>
        </table>
      </div>
      <p class="small muted" style=${{ marginTop: '8px' }}><${Prov} kind="source" text="Counts, rates and value: dataset" /> <span style=${{ marginLeft: '12px' }}><${Prov} kind="app" text="Decision, run state, budget, spend: entered here" /></span> <span style=${{ marginLeft: '12px' }}>The dataset has no spend for sponsor campaigns, so cost per meeting appears only after the team enters spend.</span></p>
    </section>

    <section>
      <button class="btn quiet" onClick=${() => setRulesOpen(!rulesOpen)} aria-expanded=${rulesOpen}><${Caret} open=${rulesOpen} /> Scale, change and stop thresholds <${Prov} kind="assume" /></button>
      ${rulesOpen && html`<div class="panel pad" style=${{ marginTop: '8px' }}>
        <div class="form-grid">${RULE_FIELDS.map(([k, label, step]) => html`<${Field} label=${label}><${NumInput} cls="input num" width=${120} value=${snap.rules[k]} step=${step} min="0" label=${label} onCommit=${(v) => v != null && store.setRules({ [k]: v })} /><//>`)}</div>
        <div class="row" style=${{ marginTop: '12px' }}><button class="btn sm" onClick=${() => store.setRules({ ...DEFAULT_RULES })}>Restore default thresholds</button><span class="small muted">Changing a threshold re-evaluates every campaign and the Needs attention list.</span></div>
      </div>`}
    </section>

    <${WhatChanged} />
    ${adding && html`<${AddCampaign} onClose=${() => setAdding(false)} />`}
  </div>`;
}
