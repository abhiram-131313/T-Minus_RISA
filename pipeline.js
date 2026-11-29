// pipeline.js — work the deals: every opportunity, the rescue queue, and the collections ledger.
import { html, useState, useMemo, useApp, inr, num, Meter, Prov, Modal, Field, OwnerSelect, Empty, fmtDate, fmtShort, titleCase, today } from './kit.js';
import { SegBar } from './charts.js';
import { STAGES, CLOSED_STAGES, OPEN_STAGES, addDays, ts, istIso } from '../engine.js';

const STAGE_COLOR = { prospecting: '#9dc8f7', contacted: '#6aabf1', proposal_sent: '#338ced', negotiating: '#1b64be', partner_confirmed: 'var(--good)', lost: 'var(--deemph)', withdrawn: 'var(--deemph)' };

/** A new record is dated on the day being viewed; with "Latest" that is the newest day in the data. */
function effectiveStamp(dateStr) {
  const now = new Date(Date.now() + 330 * 60000).toISOString().slice(11, 19);
  return `${dateStr}T${now}+05:30`;
}

function MoveStage({ opp, onClose }) {
  const { store, snap, asOf, state, toast } = useApp();
  const [f, setF] = useState({ stage: opp.is_open ? STAGES[Math.min(STAGES.length - 1, STAGES.indexOf(opp.stage) + 1)] : opp.stage, proposed: opp.proposed_value_inr, confirmed: opp.proposed_value_inr, date: asOf === 'latest' ? snap.horizon_date : asOf, owner_id: opp.owner_id });
  const last = opp.stage_since ? String(opp.stage_since).slice(0, 10) : null;
  const early = last && f.date < last;
  const save = () => {
    store.moveOpportunity({ opportunity_id: opp.opportunity_id, stage: f.stage, proposed_value_inr: f.proposed, confirmed_value_inr: f.confirmed, effective_at: effectiveStamp(f.date), owner_id: f.owner_id });
    toast(`${opp.brand_name} moved to ${titleCase(f.stage)}`); onClose();
  };
  return html`<${Modal} title=${`Move ${opp.brand_name}`} sub=${`Now: ${titleCase(opp.stage || 'no stage')} since ${fmtDate(opp.stage_since)}. This adds a new version to the stage history; earlier versions stay as they were.`} onClose=${onClose}>
    <div class="form-grid">
      <${Field} label="New stage"><select class="select" value=${f.stage} onChange=${(e) => setF({ ...f, stage: e.target.value })}>${[...STAGES, ...CLOSED_STAGES].map((s) => html`<option value=${s}>${titleCase(s)}</option>`)}</select><//>
      <${Field} label="Effective date" hint="End-of-day snapshots before this date will not show it."><input class="input" type="date" value=${f.date} onInput=${(e) => setF({ ...f, date: e.target.value })} /><//>
      <${Field} label="Proposed value ₹"><input class="input num" type="number" value=${f.proposed} onInput=${(e) => setF({ ...f, proposed: e.target.value })} /><//>
      ${f.stage === 'partner_confirmed' && html`<${Field} label="Confirmed value ₹" hint="A reported amount, not a receipt."><input class="input num" type="number" value=${f.confirmed} onInput=${(e) => setF({ ...f, confirmed: e.target.value })} /><//>`}
      <${Field} label="Owner"><${OwnerSelect} value=${f.owner_id} onChange=${(v) => setF({ ...f, owner_id: v })} team=${state.ref.team} /><//>
    </div>
    ${early && html`<p class="note warn" style=${{ marginTop: '12px' }}>This date is before the current version (${fmtDate(last)}), so the current version will still be the latest and the stage will not change.</p>`}
    <div class="actions"><button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" onClick=${save} disabled=${!f.date}>Save new version</button></div>
  <//>`;
}

function NewOpportunity({ brand, onClose }) {
  const { store, state, snap, asOf, toast } = useApp();
  const brands = useMemo(() => [...(state.tables.brands || [])].sort((a, b) => a.brand_name.localeCompare(b.brand_name)), [state]);
  const [f, setF] = useState({ brand_id: brand ? brand.brand_id : (brands[0] || {}).brand_id, sponsor_campaign_id: (brand && brand.qualification_source_campaign_id) || (state.tables.sponsor_campaigns[0] || {}).sponsor_campaign_id, support_type: 'cash', proposed: 90000, owner_id: (brand && brand.owner_id) || (state.ref.team[0] || {}).owner_id, date: asOf === 'latest' ? snap.horizon_date : asOf });
  const save = () => {
    const o = store.createOpportunity({ brand_id: f.brand_id, sponsor_campaign_id: f.sponsor_campaign_id, support_type: f.support_type, proposed_value_inr: Number(f.proposed) || 0, owner_id: f.owner_id, created_at: effectiveStamp(f.date) });
    if (o) toast(`Opportunity ${o.opportunity_id} opened`);
    onClose();
  };
  return html`<${Modal} title="Open an opportunity" sub="Creates the opportunity and its first stage version (prospecting)." onClose=${onClose}>
    <div class="form-grid">
      <${Field} label="Brand"><select class="select" value=${f.brand_id} onChange=${(e) => setF({ ...f, brand_id: e.target.value })}>${brands.map((b) => html`<option value=${b.brand_id}>${b.brand_name} (${b.brand_id})</option>`)}</select><//>
      <${Field} label="Originating campaign"><select class="select" value=${f.sponsor_campaign_id} onChange=${(e) => setF({ ...f, sponsor_campaign_id: e.target.value })}>${state.tables.sponsor_campaigns.map((c) => html`<option value=${c.sponsor_campaign_id}>${c.campaign_name}</option>`)}</select><//>
      <${Field} label="Support type"><select class="select" value=${f.support_type} onChange=${(e) => setF({ ...f, support_type: e.target.value })}><option value="cash">Cash</option><option value="in_kind">In kind</option></select><//>
      <${Field} label="Proposed value ₹"><input class="input num" type="number" value=${f.proposed} onInput=${(e) => setF({ ...f, proposed: e.target.value })} /><//>
      <${Field} label="Owner"><${OwnerSelect} value=${f.owner_id} onChange=${(v) => setF({ ...f, owner_id: v })} team=${state.ref.team} /><//>
      <${Field} label="Created on"><input class="input" type="date" value=${f.date} onInput=${(e) => setF({ ...f, date: e.target.value })} /><//>
    </div>
    <div class="actions"><button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" onClick=${save}>Open opportunity</button></div>
  <//>`;
}

function LogPayment({ opp, kind, outstanding, onClose }) {
  const { store, snap, asOf, toast } = useApp();
  const [f, setF] = useState({ kind, amount: outstanding > 0 ? outstanding : opp.confirmed_value_inr, date: asOf === 'latest' ? snap.horizon_date : asOf, note: '' });
  const save = () => { store.addPayment({ opportunity_id: opp.opportunity_id, kind: f.kind, amount_inr: f.amount, date: f.date, note: f.note }); toast(f.kind === 'invoice' ? 'Invoice logged' : 'Receipt logged'); onClose(); };
  return html`<${Modal} title=${`${f.kind === 'invoice' ? 'Log an invoice' : 'Log a receipt'}: ${opp.brand_name}`} sub=${`Confirmed value ${inr(opp.confirmed_value_inr, { compact: false })}. Log a receipt only when the money is in the bank.`} onClose=${onClose}>
    <div class="form-grid">
      <${Field} label="Entry"><select class="select" value=${f.kind} onChange=${(e) => setF({ ...f, kind: e.target.value })}><option value="receipt">Receipt (money in the bank)</option><option value="invoice">Invoice (money asked for)</option></select><//>
      <${Field} label="Amount ₹"><input class="input num" type="number" value=${f.amount} onInput=${(e) => setF({ ...f, amount: e.target.value })} /><//>
      <${Field} label="Date"><input class="input" type="date" value=${f.date} onInput=${(e) => setF({ ...f, date: e.target.value })} /><//>
    </div>
    <div style=${{ marginTop: '12px' }}><${Field} label="Note"><input class="input" value=${f.note} placeholder="Reference, payer, terms" onInput=${(e) => setF({ ...f, note: e.target.value })} /><//></div>
    <div class="actions"><button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" onClick=${save} disabled=${!(Number(f.amount) > 0) || !f.date}>Save entry</button></div>
  <//>`;
}

export function Pipeline() {
  const { store, state, snap, tab, setTab, toast, askCopilot } = useApp();
  const view = tab || 'opportunities';
  const [modal, setModal] = useState(null);
  const [flt, setFlt] = useState({ stage: '', source: '', owner: '', q: '' });
  const opps = snap.rows.opportunities;
  const d = snap.diagnostics;
  const byStage = snap.opportunities_by_stage;
  const stall = snap.rules.stall_days;

  const rows = useMemo(() => {
    const rank = (o) => { const i = [...OPEN_STAGES].reverse().indexOf(o.stage); return i >= 0 ? i : o.stage === 'partner_confirmed' ? 5 : 6; };
    return opps.filter((o) => (!flt.stage || (flt.stage === 'open' ? o.is_open : o.stage === flt.stage)) && (!flt.source || o.sponsor_campaign_id === flt.source) && (!flt.owner || o.owner_id === flt.owner) && (!flt.q || `${o.brand_name} ${o.opportunity_id}`.toLowerCase().includes(flt.q.toLowerCase())))
      .sort((a, b) => rank(a) - rank(b) || (b.idle_days ?? -1) - (a.idle_days ?? -1));
  }, [opps, flt]);

  const ledger = useMemo(() => {
    const byOpp = new Map();
    for (const p of state.app.payments || []) {
      const e = byOpp.get(p.opportunity_id) || { invoiced: 0, received: 0 };
      if (p.kind === 'invoice') e.invoiced += Number(p.amount_inr) || 0; else e.received += Number(p.amount_inr) || 0;
      byOpp.set(p.opportunity_id, e);
    }
    return byOpp;
  }, [state.app.payments]);
  const confirmedCash = opps.filter((o) => o.stage === 'partner_confirmed' && o.support_type === 'cash').sort((a, b) => ts(a.stage_since) - ts(b.stage_since));
  const festStart = snap.event.starts_ms;

  const tasksForStalled = () => {
    const byOwner = new Map();
    for (const o of d.stalled_opportunities) { const k = o.owner_id || ''; if (!byOwner.has(k)) byOwner.set(k, []); byOwner.get(k).push(o); }
    for (const [owner, list] of byOwner) {
      store.addTask({ title: `Rescue ${list.length} stalled deal${list.length > 1 ? 's' : ''}: ${list.slice(0, 4).map((o) => o.brand_name).join(', ')}${list.length > 4 ? ` and ${list.length - 4} more` : ''}`, owner_id: owner || null, due_date: addDays(today(), 5), priority: 'high', linked_type: 'bet', linked_id: 'B2', rationale: `Idle more than ${stall} days; ${inr(list.reduce((a, o) => a + o.proposed_value_inr, 0))} proposed.`, source: 'rule' });
    }
    toast(`${byOwner.size} task${byOwner.size > 1 ? 's' : ''} added, one per owner`);
  };

  return html`<div class="page" data-page="pipeline">
    <section>
      <div class="spread"><h1>Pipeline</h1><button class="btn primary" onClick=${() => setModal({ type: 'new' })}>Open an opportunity</button></div>
      <div class="panel pad">
        <${SegBar} parts=${[...STAGES, ...CLOSED_STAGES].map((s) => ({ name: titleCase(s), value: byStage[s], text: `${byStage[s]}`, color: STAGE_COLOR[s] }))} />
        <div class="row wrap" style=${{ marginTop: '10px', gap: '18px' }}>
          ${[...STAGES, ...CLOSED_STAGES].map((s) => html`<div><span class="small muted"><i style=${{ display: 'inline-block', width: '9px', height: '9px', borderRadius: '2px', background: STAGE_COLOR[s], marginRight: '5px' }}></i>${titleCase(s)}</span><br /><b class="num">${byStage[s]}</b>${OPEN_STAGES.includes(s) ? html` <span class="faint small num">${inr(snap.value.open_pipeline_by_stage_inr[s])}</span>` : ''}</div>`)}
          <div style=${{ marginLeft: 'auto' }}><span class="small muted">Open pipeline, proposed</span><br /><b class="num">${inr(snap.value.open_pipeline_inr)}</b></div>
        </div>
      </div>
    </section>

    <div class="tabs" role="tablist">
      ${[['opportunities', `Opportunities (${opps.length})`], ['rescue', `Rescue queue (${d.stalled_opportunities.length + d.unworked_qualified_brands.length})`], ['collections', 'Collections']].map(([k, l]) => html`<button role="tab" aria-selected=${view === k} onClick=${() => setTab(k)}>${l}</button>`)}
    </div>

    ${view === 'opportunities' && html`<section>
      <div class="row wrap" style=${{ marginBottom: '10px' }}>
        <select class="select sm" aria-label="Filter by stage" value=${flt.stage} onChange=${(e) => setFlt({ ...flt, stage: e.target.value })}><option value="">All stages</option><option value="open">All open</option>${[...STAGES, ...CLOSED_STAGES].map((s) => html`<option value=${s}>${titleCase(s)}</option>`)}</select>
        <select class="select sm" aria-label="Filter by source" value=${flt.source} onChange=${(e) => setFlt({ ...flt, source: e.target.value })}><option value="">All sources</option>${snap.campaigns.map((c) => html`<option value=${c.sponsor_campaign_id}>${c.campaign_name}</option>`)}</select>
        <select class="select sm" aria-label="Filter by owner" value=${flt.owner} onChange=${(e) => setFlt({ ...flt, owner: e.target.value })}><option value="">All owners</option>${state.ref.team.map((t) => html`<option value=${t.owner_id}>${t.owner_name}</option>`)}</select>
        <input class="input sm" placeholder="Search brand" aria-label="Search brand" value=${flt.q} onInput=${(e) => setFlt({ ...flt, q: e.target.value })} />
        <span class="small muted">${rows.length} shown</span>
      </div>
      <div class="table-wrap" style=${{ maxHeight: '62vh' }} data-testid="opp-table"><table class="t">
        <thead><tr><th>Brand</th><th>Source</th><th>Stage</th><th>Since</th><th style=${{ minWidth: '120px' }}>Idle</th><th class="right">Proposed</th><th class="right">Confirmed</th><th>Type</th><th>Owner</th><th></th></tr></thead>
        <tbody>${rows.map((o) => html`<tr data-opp=${o.opportunity_id}>
          <td><b>${o.brand_name}</b> <span class="faint small">${o.opportunity_id}</span></td>
          <td class="small">${o.originating_campaign_name}</td>
          <td><span class="chip" style=${{ borderColor: STAGE_COLOR[o.stage] }}>${titleCase(o.stage || 'no stage')}</span></td>
          <td class="small nowrap">${fmtShort(o.stage_since)}</td>
          <td>${o.is_open ? html`<div class="row"><span class="num small" style=${{ width: '34px' }}>${o.idle_days}d</span><div class="grow"><${Meter} thin color=${o.idle_days > stall ? 'var(--serious)' : null} value=${Math.min(o.idle_days, stall * 3)} max=${stall * 3} tick=${stall} title=${`${o.idle_days} days since the last stage change; stalled after ${stall}`} /></div></div>` : html`<span class="faint small">closed</span>`}</td>
          <td class="right num">${inr(o.proposed_value_inr, { compact: false })}</td>
          <td class="right num">${o.confirmed_value_inr ? inr(o.confirmed_value_inr, { compact: false }) : '—'}</td>
          <td class="small">${o.support_type === 'cash' ? 'Cash' : 'In kind'}</td>
          <td class="small nowrap">${o.owner_name || '—'}</td>
          <td class="right"><button class="btn sm" onClick=${() => setModal({ type: 'move', opp: o })}>Move stage</button></td>
        </tr>`)}</tbody>
      </table></div>
    </section>`}

    ${view === 'rescue' && html`<section>
      <div class="spread" style=${{ marginBottom: '8px' }}><h2 style=${{ margin: 0 }}>Stalled: open and unchanged for more than ${stall} days (${d.stalled_opportunities.length}, ${inr(d.stalled_value_inr)} proposed)</h2>
        <div class="row"><button class="btn sm" onClick=${() => askCopilot('Which stalled opportunities should we rescue first? Propose tasks with owners.')}>Ask copilot</button><button class="btn sm" disabled=${!d.stalled_opportunities.length} onClick=${tasksForStalled}>Add a task per owner</button></div></div>
      ${d.stalled_opportunities.length ? html`<div class="table-wrap" style=${{ maxHeight: '44vh', marginBottom: '22px' }}><table class="t">
        <thead><tr><th>Brand</th><th>Stage</th><th class="right">Idle days</th><th class="right">Proposed</th><th>Owner</th><th>Source</th><th></th></tr></thead>
        <tbody>${d.stalled_opportunities.map((o) => html`<tr><td><b>${o.brand_name}</b> <span class="faint small">${o.opportunity_id}</span></td><td>${titleCase(o.stage)}</td><td class="right num">${o.idle_days}</td><td class="right num">${inr(o.proposed_value_inr, { compact: false })}</td><td class="small">${o.owner_name}</td><td class="small">${o.originating_campaign_name}</td><td class="right"><button class="btn sm" onClick=${() => setModal({ type: 'move', opp: o })}>Move stage</button></td></tr>`)}</tbody></table></div>` : html`<${Empty}>No open opportunity has been idle that long on this date.<//>`}

      <h2>Qualified with no opportunity (${d.unworked_qualified_brands.length})</h2>
      ${d.unworked_qualified_brands.length ? html`<div class="table-wrap" style=${{ maxHeight: '44vh', marginBottom: '22px' }}><table class="t">
        <thead><tr><th>Brand</th><th>Industry</th><th>Qualified since</th><th class="right">Days waiting</th><th>Qualified through</th><th>Owner</th><th></th></tr></thead>
        <tbody>${d.unworked_qualified_brands.map((b) => html`<tr><td><b>${b.brand_name}</b> <span class="faint small">${b.brand_id}</span></td><td class="small">${b.industry}</td><td class="small">${fmtDate(b.status_since)}</td><td class="right num">${b.days_in_status}</td><td class="small">${b.qualification_source_campaign_name}</td><td class="small">${b.owner_name}</td><td class="right"><button class="btn sm" onClick=${() => setModal({ type: 'new', brand: b })}>Open opportunity</button></td></tr>`)}</tbody></table></div>` : html`<${Empty}>Every qualified brand has an opportunity on this date.<//>`}

      ${d.open_opportunities_on_unqualified_brands.length > 0 && html`<p class="note">${d.open_opportunities_on_unqualified_brands.length} open opportunities belong to brands that are not currently qualified: ${d.open_opportunities_on_unqualified_brands.slice(0, 8).map((o) => o.brand_name).join(', ')}${d.open_opportunities_on_unqualified_brands.length > 8 ? '…' : ''}. Qualification and opportunity stage are separate records in the dataset.</p>`}
    </section>`}

    ${view === 'collections' && html`<section>
      <p class="lede"><${Prov} kind="app" text="Entered by the team" /> The dataset reports each partnership's value and says it is not proof of a bank receipt. This ledger is the only record of cash; the Overview and the copilot count only what is logged here.</p>
      <div class="band" style=${{ marginBottom: '14px' }}>
        <div class="tile"><div class="label">Confirmed, cash-type</div><div class="value num">${inr(snap.value.confirmed_cash_type_inr)}</div><div class="sub">${snap.value.confirmed_cash_type_count} partners. In-kind partners are not listed.</div></div>
        <div class="tile"><div class="label">Invoiced</div><div class="value num">${inr(snap.cash.invoiced_inr)}</div><div class="sub">${snap.cash.invoices} invoices</div></div>
        <div class="tile"><div class="label">Received</div><div class="value num" data-testid="cash-received">${snap.cash.has_records ? inr(snap.cash.received_inr) : '₹0 logged'}</div><div class="sub">${snap.cash.receipts} receipts</div></div>
        <div class="tile"><div class="label">Not yet received</div><div class="value num">${inr(Math.max(0, snap.value.confirmed_cash_type_inr - snap.cash.received_inr))}</div><div class="sub">Against reported value</div></div>
      </div>
      ${confirmedCash.length ? html`<div class="table-wrap" style=${{ maxHeight: '52vh' }} data-testid="collections-table"><table class="t">
        <thead><tr><th>Partner</th><th>Confirmed on</th><th class="right">Days before the fest</th><th class="right">Reported value</th><th class="right">Invoiced</th><th class="right">Received</th><th style=${{ minWidth: '110px' }}>Collected</th><th></th></tr></thead>
        <tbody>${confirmedCash.map((o) => { const l = ledger.get(o.opportunity_id) || { invoiced: 0, received: 0 }; const lead = festStart != null ? Math.floor((festStart - ts(o.stage_since)) / 86400000) : null; return html`<tr data-opp=${o.opportunity_id}>
          <td><b>${o.brand_name}</b> <span class="faint small">${o.opportunity_id}</span></td><td class="small">${fmtDate(o.stage_since)}</td><td class="right num">${lead == null ? '—' : lead}</td>
          <td class="right num">${inr(o.confirmed_value_inr, { compact: false })}</td><td class="right num">${l.invoiced ? inr(l.invoiced, { compact: false }) : '—'}</td><td class="right num">${l.received ? inr(l.received, { compact: false }) : '—'}</td>
          <td><${Meter} thin goal value=${l.received} max=${o.confirmed_value_inr || 1} title=${`${inr(l.received)} of ${inr(o.confirmed_value_inr)}`} /></td>
          <td class="right nowrap"><button class="btn sm" onClick=${() => setModal({ type: 'pay', opp: o, kind: 'invoice', outstanding: o.confirmed_value_inr - l.invoiced })}>Invoice</button> <button class="btn sm" onClick=${() => setModal({ type: 'pay', opp: o, kind: 'receipt', outstanding: o.confirmed_value_inr - l.received })}>Receipt</button></td>
        </tr>`; })}</tbody></table></div>` : html`<${Empty}>No cash-type partnership is confirmed on this date.<//>`}
      ${(state.app.payments || []).length > 0 && html`<h2 style=${{ marginTop: '20px' }}>Ledger entries</h2>
        <div class="table-wrap" style=${{ maxHeight: '36vh' }}><table class="t"><thead><tr><th>Date</th><th>Entry</th><th>Partner</th><th class="right">Amount</th><th>Note</th><th></th></tr></thead>
        <tbody>${[...state.app.payments].sort((a, b) => String(b.date).localeCompare(String(a.date))).map((p) => html`<tr><td class="small">${fmtDate(p.date)}</td><td>${p.kind === 'invoice' ? 'Invoice' : 'Receipt'}</td><td>${p.brand_name || p.opportunity_id}</td><td class="right num">${inr(p.amount_inr, { compact: false })}</td><td class="small">${p.note}</td><td class="right"><button class="btn sm danger" onClick=${() => store.deletePayment(p.payment_id)}>Delete</button></td></tr>`)}</tbody></table></div>`}
    </section>`}

    ${modal && modal.type === 'move' && html`<${MoveStage} opp=${modal.opp} onClose=${() => setModal(null)} />`}
    ${modal && modal.type === 'new' && html`<${NewOpportunity} brand=${modal.brand} onClose=${() => setModal(null)} />`}
    ${modal && modal.type === 'pay' && html`<${LogPayment} opp=${modal.opp} kind=${modal.kind} outstanding=${modal.outstanding} onClose=${() => setModal(null)} />`}
  </div>`;
}
