// planner.js — the target model behind slide 1, as running code.
// Cash before the fest = partners signed x average value x cash-type share x share collected in time
//                        + prepaid self-serve packages.
// Every input is either SOURCED (computed from the season data, so it moves when the data changes)
// or an ASSUMPTION (a number the team chose, editable in the Plan screen).

import { snapshot, eventInfo, ts, DAY } from './engine.js';

const WARM_CHANNELS = ['introduction', 'web_inbound'];

/** Inputs that come straight from the data. */
export function baselineFromData(tables, app = {}) {
  const s = snapshot(tables, app, 'latest', { withRows: true });
  const ev = eventInfo(tables);
  const channelOf = new Map((tables.sponsor_campaigns || []).map((c) => [c.sponsor_campaign_id, c.channel]));
  const isWarm = (campaignId) => WARM_CHANNELS.includes(channelOf.get(campaignId));
  const warmBrands = s.rows.brands.filter((b) => b.touched && isWarm(b.first_touch_campaign_id));
  const coldBrands = s.rows.brands.filter((b) => b.touched && !isWarm(b.first_touch_campaign_id));
  const confirmed = s.rows.opportunities.filter((o) => o.stage === 'partner_confirmed');
  const stalledLate = s.rows.opportunities.filter((o) => o.is_open && ['proposal_sent', 'negotiating'].includes(o.stage) && (o.idle_days ?? 0) > s.rules.stall_days);
  const unworked = s.diagnostics.unworked_qualified_brands;
  const cashDeals = confirmed.filter((o) => o.support_type === 'cash');
  const curve = cashDeals.map((o) => ({
    opportunity_id: o.opportunity_id,
    value_inr: o.confirmed_value_inr,
    lead_days: ev.starts_ms != null ? (ev.starts_ms - (ts(o.first_confirmed_at) ?? ts(o.stage_since))) / DAY : null,
  })).filter((x) => x.lead_days != null);
  const coldAttempts = s.rows.attempts.filter((a) => !isWarm(a.sponsor_campaign_id)).length;
  const warmProposals = s.rows.opportunities.filter((o) => isWarm(o.sponsor_campaign_id) && o.reached_proposal).length;
  const coldConfirmed = confirmed.filter((o) => !isWarm(o.sponsor_campaign_id)).length;
  return {
    season: ev.name,
    partners_confirmed: confirmed.length,
    partners_cash_type: cashDeals.length,
    confirmed_value_inr: s.value.confirmed_value_inr,
    confirmed_cash_type_inr: s.value.confirmed_cash_type_inr,
    avg_deal_inr: confirmed.length ? s.value.confirmed_value_inr / confirmed.length : 0,
    cash_type_share: s.value.confirmed_value_inr > 0 ? s.value.confirmed_cash_type_inr / s.value.confirmed_value_inr : 0,
    warm_brands: warmBrands.length,
    warm_brands_signed: warmBrands.filter((b) => b.confirmed_partner).length,
    warm_rate: warmBrands.length ? warmBrands.filter((b) => b.confirmed_partner).length / warmBrands.length : 0,
    warm_proposals: warmProposals,
    proposals_per_warm_brand: warmBrands.length ? warmProposals / warmBrands.length : 0,
    proposals_sent: s.rows.opportunities.filter((o) => o.reached_proposal).length,
    brands_worked: s.rows.brands.filter((b) => b.touched).length,
    cold_brands: coldBrands.length,
    cold_attempts: coldAttempts,
    cold_confirmed: coldConfirmed,
    meetings_held: s.counts.meetings_held,
    meetings_per_deal: confirmed.length ? s.counts.meetings_held / confirmed.length : 0,
    unworked_qualified: unworked.length,
    stalled_late_stage: stalledLate.length,
    stalled_late_stage_value_inr: stalledLate.reduce((a, o) => a + o.proposed_value_inr, 0),
    rescue_accounts: unworked.length + stalledLate.length,
    signing_curve: curve,
    visitors: (app.ref && app.ref.attendee_audience && app.ref.attendee_audience.verified_unique_external_visitors) || null,
  };
}

/** Share of cash-type value signed at least `lagDays` before the fest opened, on last season's signing dates. */
export function onTimeShare(curve, lagDays) {
  const total = curve.reduce((a, x) => a + x.value_inr, 0);
  if (!total) return 0;
  return curve.filter((x) => x.lead_days >= lagDays).reduce((a, x) => a + x.value_inr, 0) / total;
}

export const PLAN_ASSUMPTIONS = {
  base: {
    label: 'Base',
    renew_rate: 0.5,            // of last season's partners. Benchmark: 68% first-year renewal in a published 50-year sponsorship study; halved-ish for annual team turnover.
    rescue_rate: 0.2,           // of qualified-but-never-proposed brands plus deals stalled at proposal/negotiation
    new_warm_brands: 36,        // new brands via introductions and inbound. Last season: 44.
    price_uplift: 0,            // on last season's average deal
    cash_type_share: null,      // null = use last season's share
    inventory_cap: 45,          // full partnerships a two-day fest can deliver well
    closers: 3,
    meetings_per_closer_week: 4,
    selling_weeks: 10,
    advance_share: 0.6,         // share of cash-type value on pay-on-signing terms
    payment_lag_days: 30,       // terms for everyone else
    signing_shift_days: 0,      // how many days earlier deals sign than last season
    slippage: 0.03,
    self_serve_units: 8,
    self_serve_price_inr: 20000,
  },
  stretch: {
    label: 'Stretch',
    renew_rate: 0.68,
    rescue_rate: 0.35,
    new_warm_brands: 66,
    price_uplift: 0.2,          // every deal last season closed at 100% of the ask, and stretch demand exceeds inventory
    cash_type_share: 0.95,
    inventory_cap: 45,
    closers: 4,
    meetings_per_closer_week: 4,
    selling_weeks: 10,
    advance_share: 0.85,
    payment_lag_days: 30,
    signing_shift_days: 7,
    slippage: 0.03,
    self_serve_units: 20,
    self_serve_price_inr: 25000,
  },
};

export function runPlan(tables, app = {}, scenario = 'base', overrides = {}) {
  const B = baselineFromData(tables, app);
  const saved = (app.plan && app.plan[scenario]) || {};
  const P = { ...(PLAN_ASSUMPTIONS[scenario] || PLAN_ASSUMPTIONS.base), ...saved, ...overrides };
  const cashShare = P.cash_type_share == null ? B.cash_type_share : Number(P.cash_type_share);
  const avg = B.avg_deal_inr * (1 + Number(P.price_uplift));

  const lanes = [
    { key: 'renew', label: "Renew last season's partners", accounts: B.partners_confirmed, accounts_basis: 'sourced', rate: Number(P.renew_rate), rate_basis: 'assumption' },
    { key: 'rescue', label: 'Rescue stalled deals and unworked qualified brands', accounts: B.rescue_accounts, accounts_basis: 'sourced', rate: Number(P.rescue_rate), rate_basis: 'assumption' },
    { key: 'new_warm', label: 'New warm brands (introductions, referrals, inbound)', accounts: Number(P.new_warm_brands), accounts_basis: 'assumption', rate: B.warm_rate, rate_basis: 'sourced' },
  ].map((l) => ({ ...l, demand: l.accounts * l.rate }));

  const demand = lanes.reduce((a, l) => a + l.demand, 0);
  const meetingCapacity = P.closers * P.meetings_per_closer_week * P.selling_weeks;
  const capacityPartners = B.meetings_per_deal > 0 ? meetingCapacity / B.meetings_per_deal : Infinity;
  const signed = Math.min(demand, Number(P.inventory_cap), capacityPartners);
  const binding = signed >= demand - 1e-9 ? 'demand' : (Number(P.inventory_cap) <= capacityPartners ? 'inventory' : 'team capacity');
  const scale = demand > 0 ? signed / demand : 0;
  for (const l of lanes) {
    l.partners = l.demand * scale;
    l.reported_value_inr = l.partners * avg;
    l.cash_type_value_inr = l.reported_value_inr * cashShare;
  }

  const reported = signed * avg;
  const cashType = reported * cashShare;
  const lagShare = onTimeShare(B.signing_curve, Number(P.payment_lag_days) - Number(P.signing_shift_days));
  const baselineCollect = onTimeShare(B.signing_curve, Number(P.payment_lag_days)) * (1 - P.slippage); // no advance terms, last season's dates
  const collect = (Number(P.advance_share) + (1 - Number(P.advance_share)) * lagShare) * (1 - P.slippage);
  const fromPartners = cashType * collect;
  const selfServe = Number(P.self_serve_units) * Number(P.self_serve_price_inr);
  const total = fromPartners + selfServe;

  // Additive split of the target, so the five bets do not double count each other.
  const cashAtLastPrice = signed * B.avg_deal_inr * B.cash_type_share;
  const laneAtBaseline = (key) => { const l = lanes.find((x) => x.key === key); return l.partners * B.avg_deal_inr * B.cash_type_share * baselineCollect; };
  const decomposition = {
    renew_and_rescue_inr: laneAtBaseline('renew') + laneAtBaseline('rescue'),
    new_warm_inr: laneAtBaseline('new_warm'),
    price_and_mix_inr: (cashType - cashAtLastPrice) * baselineCollect,
    cash_first_terms_inr: cashType * (collect - baselineCollect),
    self_serve_inr: selfServe,
  };

  // Funnel counts for the plan. Every renewal and rescue account gets a proposal (assumption);
  // new warm brands reach proposal at last season's rate (sourced).
  const brandsWorked = B.partners_confirmed + B.rescue_accounts + Number(P.new_warm_brands);
  const proposals = B.partners_confirmed + B.rescue_accounts + Number(P.new_warm_brands) * B.proposals_per_warm_brand;

  const visitors = B.visitors;
  return {
    scenario, label: P.label || scenario, inputs: P, baseline: B,
    lanes,
    partners_demand: demand, partners_signed: signed, binding_constraint: binding,
    average_deal_inr: avg, cash_type_share: cashShare,
    reported_value_inr: reported, cash_type_value_inr: cashType,
    on_time_share_without_advance: lagShare,
    collection_rate: collect, baseline_collection_rate: baselineCollect,
    cash_from_partners_inr: fromPartners, self_serve_cash_inr: selfServe,
    cash_before_fest_inr: total,
    decomposition,
    brands_worked: brandsWorked, proposals_planned: proposals,
    meetings_needed: signed * B.meetings_per_deal, meeting_capacity: meetingCapacity,
    reported_value_per_visitor_inr: visitors ? reported / visitors : null,
    last_season_value_per_visitor_inr: visitors ? B.confirmed_value_inr / visitors : null,
    multiple_of_last_season_cash_type: B.confirmed_cash_type_inr ? total / B.confirmed_cash_type_inr : null,
  };
}

/** Which single assumption moves the answer most: each input nudged by +/-20% (rates capped at 1). */
export function sensitivity(tables, app, scenario = 'base') {
  const base = runPlan(tables, app, scenario);
  const keys = ['renew_rate', 'rescue_rate', 'new_warm_brands', 'advance_share', 'inventory_cap', 'self_serve_units', 'payment_lag_days'];
  return keys.map((k) => {
    const v = Number(base.inputs[k]);
    const cap = (x) => (['renew_rate', 'rescue_rate', 'advance_share'].includes(k) ? Math.min(1, x) : x);
    const lo = runPlan(tables, app, scenario, { [k]: cap(v * 0.8) }).cash_before_fest_inr;
    const hi = runPlan(tables, app, scenario, { [k]: cap(v * 1.2) }).cash_before_fest_inr;
    return { input: k, value: v, cash_at_minus_20pct: lo, cash_at_plus_20pct: hi, swing_inr: Math.abs(hi - lo) };
  }).sort((a, b) => b.swing_inr - a.swing_inr);
}
