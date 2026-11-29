"""Independent pandas implementation of the headline metrics, written to tests/reference.json.
The JS engine is tested against this file. Usage: python3 -I scripts/reference.py <xlsx> <out.json>"""
import sys, json
import pandas as pd

path, out = sys.argv[1], sys.argv[2]
S = lambda n: pd.read_excel(path, sheet_name=n)
brands, contacts, camps, targets = S("Brands"), S("Sponsor contacts"), S("Sponsor campaigns"), S("Targets")
IT = S("Sponsor interactions").drop_duplicates(subset=["interaction_id"])
QH = S("Brand qualification").drop_duplicates(subset=["history_id"])
OPP = S("Partner opportunities")
OH = S("Opportunity history").drop_duplicates(subset=["history_id"])
ROOT = ["outreach_sent", "introduction_received", "web_inbound"]
OPEN = ["prospecting", "contacted", "proposal_sent", "negotiating"]
RANK = {s: i for i, s in enumerate(["prospecting", "contacted", "proposal_sent", "negotiating", "partner_confirmed"])}
DATA_END = max(IT.occurred_at.max(), QH.effective_at.max(), OH.effective_at.max(), pd.Timestamp("2025-04-20 23:59:59.999"))


def snap(date):
    if date == "latest":
        c = pd.Timestamp.max; horizon = DATA_END
    else:
        c = pd.Timestamp(date) + pd.Timedelta(hours=23, minutes=59, seconds=59, milliseconds=999); horizon = c
    it = IT[IT.occurred_at <= c]
    roots = it[it.event_type.isin(ROOT)].sort_values(["occurred_at", "attempt_id"]).copy()
    roots["seq"] = roots.groupby(["contact_id", "sponsor_campaign_id"]).cumcount() + 1
    rep = it[it.event_type == "replied"].groupby("attempt_id").outcome.first()
    held = set(it[it.event_type == "meeting_held"].attempt_id)
    roots["replied"] = roots.attempt_id.isin(rep.index)
    roots["outcome"] = roots.attempt_id.map(rep)
    roots["held"] = roots.attempt_id.isin(held)
    q = QH[QH.effective_at <= c].sort_values(["brand_id", "effective_at", "history_id"]).groupby("brand_id").tail(1)
    b = brands[brands.created_at <= c]
    q = q[q.brand_id.isin(b.brand_id)]
    opps = OPP[OPP.created_at <= c]
    ohc = OH[(OH.effective_at <= c) & OH.opportunity_id.isin(opps.opportunity_id)]
    cur = ohc.sort_values(["opportunity_id", "effective_at", "history_id"]).groupby("opportunity_id").tail(1).merge(opps[["opportunity_id", "support_type", "sponsor_campaign_id", "created_at"]], on="opportunity_id")
    maxrank = ohc.assign(r=ohc.stage.map(RANK)).groupby("opportunity_id").r.max()
    ever_conf = set(ohc[ohc.stage == "partner_confirmed"].opportunity_id)
    conf = cur[cur.stage == "partner_confirmed"]
    op = cur[cur.stage.isin(OPEN)].copy()
    op["idle"] = ((horizon - op.effective_at).dt.total_seconds() // 86400)
    qualified = q[q.qualification_status == "qualified"].copy()
    qualified["days"] = ((horizon - qualified.effective_at).dt.total_seconds() // 86400)
    unworked = qualified[~qualified.brand_id.isin(opps.brand_id) & (qualified.days >= 3)]
    tg = targets[targets.effective_at <= c].sort_values("effective_at").tail(1)
    res = {
        "counts": {
            "contacts": int((contacts.created_at <= c).sum()),
            "interaction_rows": len(it), "attempts": int(roots.attempt_id.nunique()),
            "first_attempts": int((roots.seq == 1).sum()), "followup_attempts": int((roots.seq > 1).sum()),
            "outreach_sent": int((it.event_type == "outreach_sent").sum()), "delivered": int((it.event_type == "delivered").sum()),
            "introductions_received": int((it.event_type == "introduction_received").sum()), "web_inbound": int((it.event_type == "web_inbound").sum()),
            "replies": int((it.event_type == "replied").sum()),
            "positive_replies": int(((it.event_type == "replied") & (it.outcome == "positive")).sum()),
            "meetings_booked": int((it.event_type == "meeting_booked").sum()), "meetings_held": int((it.event_type == "meeting_held").sum()),
            "opt_outs": int((it.event_type == "opt_out").sum()),
            "contacts_touched": int(roots.contact_id.nunique()),
        },
        "funnel": {
            "brands_researched": len(b), "brands_touched": int(roots.brand_id.nunique()),
            "brands_replied": int(roots[roots.replied].brand_id.nunique()),
            "brands_positive_reply": int(roots[roots.outcome == "positive"].brand_id.nunique()),
            "brands_meeting_held": int(roots[roots.held].brand_id.nunique()),
            "brands_qualified_now": len(qualified),
            "brands_with_opportunity": int(opps.brand_id.nunique()),
            "opportunities_created": len(opps),
            "opportunities_reached_proposal": int((maxrank >= 2).sum()),
            "opportunities_reached_negotiating": int((maxrank >= 3).sum()),
            "opportunities_ever_confirmed": len(ever_conf),
            "confirmed_partnerships_now": len(conf),
        },
        "qualification": {k: int(v) for k, v in q.qualification_status.value_counts().items()},
        "opportunities_by_stage": {k: int(v) for k, v in cur.stage.value_counts().items()},
        "value": {
            "confirmed_value_inr": float(conf.confirmed_value_inr.sum()),
            "confirmed_cash_type_inr": float(conf[conf.support_type == "cash"].confirmed_value_inr.sum()),
            "confirmed_in_kind_inr": float(conf[conf.support_type != "cash"].confirmed_value_inr.sum()),
            "open_pipeline_inr": float(op.proposed_value_inr.sum()),
        },
        "target": None if tg.empty else {"qualified_brands_goal": int(tg.qualified_brands_goal.iloc[0]), "confirmed_partnerships_goal": int(tg.confirmed_partnerships_goal.iloc[0]), "version": tg.target_version.iloc[0]},
        "diagnostics": {
            "stalled_opportunities": int((op.idle > 14).sum()), "stalled_value_inr": float(op[op.idle > 14].proposed_value_inr.sum()),
            "unworked_qualified_brands": len(unworked),
            "followup_replies": int(roots[(roots.seq > 1) & roots.replied].shape[0]),
        },
        "campaigns": {},
    }
    for cid in camps.sponsor_campaign_id:
        r = roots[roots.sponsor_campaign_id == cid]
        o = cur[cur.sponsor_campaign_id == cid]
        f = r[r.seq == 1]
        res["campaigns"][cid] = {
            "attempts": len(r), "first_attempts": len(f), "followup_attempts": int((r.seq > 1).sum()),
            "replies": int(r.replied.sum()), "replies_on_first": int(f.replied.sum()),
            "positive_replies": int((r.outcome == "positive").sum()),
            "meetings_held": int(r.held.sum()), "brands_touched": int(r.brand_id.nunique()),
            "brands_meeting_held": int(r[r.held].brand_id.nunique()),
            "qualified_brands": int((qualified.sponsor_campaign_id == cid).sum()),
            "opportunities": len(o), "confirmed_partnerships": int((o.stage == "partner_confirmed").sum()),
            "confirmed_value_inr": float(o[o.stage == "partner_confirmed"].confirmed_value_inr.sum()),
            "open_pipeline_inr": float(o[o.stage.isin(OPEN)].proposed_value_inr.sum()),
            "opps_lost": int((o.stage == "lost").sum()), "opps_withdrawn": int((o.stage == "withdrawn").sum()),
        }
    return res


dates = ["2025-01-14", "2025-01-15", "2025-01-21", "2025-01-31", "2025-02-15", "2025-02-25", "2025-02-28", "2025-03-14", "2025-03-15", "2025-03-19", "2025-03-20", "2025-03-31", "2025-04-02", "2025-04-11", "2025-04-13", "2025-04-20", "latest"]
ref = {d: snap(d) for d in dates}
json.dump(ref, open(out, "w"), indent=0)
print("wrote", out, "dates", len(dates))
print("latest funnel:", ref["latest"]["funnel"])
print("latest diag:", ref["latest"]["diagnostics"], ref["latest"]["value"])
