"""Convert the original Sponsor workbook into data/seed.json (no values changed).

Usage: python3 -I scripts/build_seed.py <Sponsor_Dataset.xlsx> <Attendee_Dataset.xlsx|-> <out.json>

Rows are copied exactly as supplied, duplicates included; the app de-duplicates at load
so the data-quality report can show what was removed. Datetimes are written as ISO 8601
with the +05:30 offset the workbook's Read me specifies.
"""
import sys, json, datetime as dt
import openpyxl

sponsor_path, attendee_path, out_path = sys.argv[1], sys.argv[2], sys.argv[3]

SHEETS = {
    "Event": "event",
    "Targets": "targets",
    "Brands": "brands",
    "Sponsor contacts": "contacts",
    "Sponsor campaigns": "sponsor_campaigns",
    "Sponsor interactions": "sponsor_interactions",
    "Brand qualification": "brand_qualification_history",
    "Partner opportunities": "opportunities",
    "Opportunity history": "opportunity_history",
    "Sponsor activations": "sponsor_activations",
}
DATE_ONLY = {"history_start", "history_end"}


def conv(col, v):
    if isinstance(v, dt.datetime):
        if col in DATE_ONLY:
            return v.strftime("%Y-%m-%d")
        return v.strftime("%Y-%m-%dT%H:%M:%S") + "+05:30"
    if isinstance(v, float) and v.is_integer():
        return int(v)
    return v


def read(ws):
    rows = [r for r in ws.iter_rows(values_only=True) if not all(c is None for c in r)]
    header = [str(h) for h in rows[0]]
    return [{h: conv(h, c) for h, c in zip(header, r)} for r in rows[1:]]


wb = openpyxl.load_workbook(sponsor_path, data_only=True)
tables = {name: read(wb[sheet]) for sheet, name in SHEETS.items()}
readme = [r["description"] for r in read(wb["Read me"])]
field_guide = read(wb["Field guide"])

# Team dictionary: every owner_id/owner_name pair seen in either workbook.
team = {}
for rows in tables.values():
    for r in rows:
        if r.get("owner_id") and r.get("owner_name"):
            team[r["owner_id"]] = r["owner_name"]

attendee_summary = []
if attendee_path != "-":
    import pandas as pd
    S = lambda n: pd.read_excel(attendee_path, sheet_name=n)
    people = S("People")
    daily = S("Daily Marketing").drop_duplicates(subset=["activity_id"])
    reg = S("Registrations")
    rh = S("Registration History").drop_duplicates(subset=["history_id"])
    chk = S("Check-ins").drop_duplicates(subset=["event_id"])
    camps = S("Campaigns")
    for df in (people, daily, reg, rh, chk, camps):
        if "owner_id" in df and "owner_name" in df:
            for oid, on in df[["owner_id", "owner_name"]].drop_duplicates().itertuples(index=False):
                team.setdefault(oid, on)
    ext = set(people[people.person_type == "external"].person_id)
    latest = rh.sort_values(["registration_id", "effective_at", "history_id"]).groupby("registration_id").tail(1)
    latest = latest[latest.person_id.isin(ext)]
    vis = chk[(chk.result == "admitted") & (chk.verification == "verified") & chk.person_id.isin(ext)]
    for _, c in camps.iterrows():
        cid = c.campaign_id
        d = daily[daily.campaign_id == cid]
        attendee_summary.append({
            "attendee_campaign_id": cid,
            "attendee_campaign_name": c.campaign_name,
            "channel": c.channel,
            "impressions_total": int(d.impressions.sum()),
            "marketing_spend_inr": int(d.marketing_spend_inr.sum()),
            "external_registrations": int(reg[(reg.campaign_id == cid) & reg.person_id.isin(ext)].person_id.nunique()),
            "confirmed_registrations": int(latest[(latest.campaign_id == cid) & (latest.status == "confirmed")].shape[0]),
            "verified_external_visitors": int(vis[vis.campaign_id == cid].person_id.nunique()),
        })
    audience = {
        "identified_external_people": len(ext),
        "external_registrations": int(reg[reg.person_id.isin(ext)].person_id.nunique()),
        "confirmed_registrations": int((latest.status == "confirmed").sum()),
        "verified_unique_external_visitors": int(vis.person_id.nunique()),
        "attendee_marketing_spend_inr": int(daily.marketing_spend_inr.sum()),
        "impressions_total_not_unique_people": int(daily.impressions.sum()),
    }
else:
    audience = {}

seed = {
    "meta": {
        "source_file": "Sponsor_Dataset.xlsx (RISA Growth APM assignment, Challenge B)",
        "generated_by": "scripts/build_seed.py",
        "note": "Rows copied as supplied, duplicates included. No values edited.",
    },
    "tables": tables,
    "team": [{"owner_id": k, "owner_name": v} for k, v in sorted(team.items())],
    "readme": readme,
    "field_guide": field_guide,
    "attendee_campaign_summary": attendee_summary,
    "attendee_audience": audience,
}
with open(out_path, "w", encoding="utf-8") as f:
    json.dump(seed, f, ensure_ascii=False, separators=(",", ":"))
print({k: len(v) for k, v in tables.items()}, "team", team, "audience", audience, "bytes", len(json.dumps(seed, separators=(",", ":"))))
