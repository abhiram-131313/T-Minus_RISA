# T-Minus: sponsorship growth center for a Chennai college fest

RISA Labs Growth APM assignment, Challenge B (sponsorship cash collected before the festival).
Submitted by **Lakshmi Abhiram Kannapu**, BE22B025, IIT Madras.

| Deliverable | Where |
|---|---|
| Part 1: three slides (PDF) | https://drive.google.com/file/d/1mT41KrhuZ8IvdsXL9MvwtUUIKmgWISVX/view?usp=drive_link |
| Part 2: working product | https://t-minus-risa.vercel.app/ |
| Code | https://github.com/abhiram-131313/T-Minus_RISA |

**The strategy in one line.** Last season the sponsorship team ran its funnel front to back: cold lists first, payment last. It signed 24 partners, every one through a warm route, and the data cannot say how much cash it collected. The plan runs the funnel backwards (payment terms first, old accounts before new ones, the introduction before the pitch) to put **₹27.3 lakh in the bank before the gates open** (base) and **₹49.4 lakh** (stretch).

Words used throughout: *L* = lakh = ₹1,00,000. *Last season* = the CampusFest 2025 dataset supplied with the assignment. *Sourced* = computed from that dataset. *Assumption* = a number I chose, editable in the product.

---

## 1. Run it

**Hosted.** Open https://t-minus-risa.vercel.app/. Nothing to install. The copilot works if the server has a model key (section 2).

**On your machine** (Node 20 or later, no dependencies needed to run):

```bash
node server.mjs            # then open http://localhost:3000
```

To switch the copilot on locally, copy `.env.example` to `.env` and paste a Gemini key into `GEMINI_API_KEY`.

**Straight from disk.** Double-click `index.html`. The dashboard, the planner and the task board work fully. The copilot asks for a model key, which stays in that browser.

**Rebuild or test** (only if you change code):

```bash
npm install
npm run bundle             # rebuilds index.html from src/
npm test                   # 53 unit tests
python3 tests/e2e.py       # 53 browser checks (needs Playwright and Chrome)
```

## 2. Deploy (about ten minutes, free)

1. Create a GitHub repository and upload the contents of this folder (everything except `node_modules`).
2. In Vercel: **Add New > Project**, import the repository, keep the framework preset on **Other**, leave the build command empty, press **Deploy**. `index.html` is already built; `api/llm.js` becomes a serverless function.
3. Create a free Gemini API key at https://aistudio.google.com/apikey.
4. In Vercel: **Project > Settings > Environment Variables**, add `GEMINI_API_KEY` with that key, then **Deployments > Redeploy**.
5. Smoke test:
   - Open `<your link>/api/llm`. It should show `{"configured":true,"provider":"gemini","model":"gemini-3.5-flash"}`.
   - In the app, ask the copilot the three questions in section 3, step 3.
   - If a model name is rejected, set `LLM_MODEL` in Vercel to a model listed in Google AI Studio. The proxy also falls back through `LLM_FALLBACK_MODELS` on its own. Gemini model names and free-tier limits change over time, so this is the first thing to check if the copilot stops answering.

The key never reaches the browser: the page calls `/api/llm`, which adds the key and forwards the request. Any OpenAI-compatible provider works instead of Gemini (see `.env.example`).

## 3. What to try (a ten-minute tour that covers the brief)

1. **Measure.** *Overview* shows goal versus actual, the path from prospect to cash, and pace against the goal. Drag the **date ruler** at the top to any day of the season: every number is recomputed as of the end of that day.
2. **Diagnose.** Drag the ruler to **24 January 2025**. *Campaigns* shows the rule verdict "stop" for Brand Discovery Email (11 first approaches, none positive). Open the row to see why. *Pipeline* lists stalled deals and qualified brands nobody followed up.
3. **Ask the copilot** (panel on the right):
   - "Which campaigns should we stop, and line up the next steps as tasks." It answers with counts, then shows a decision card and task cards. **Nothing is saved until you press Confirm.** Confirm one and find it under *Work*, with an entry in the change log.
   - A follow-up: "And as of 1 March?" It keeps the thread and moves the date.
   - A question the data cannot answer: "How much sponsorship cash have we collected?" It says the amount is unknown, not zero, because the dataset has no receipts. Then log a receipt under *Pipeline > Collections* and ask again: it gives the exact figure and labels it as entered by the team.
   - Others worth trying: "What is our cost per confirmed partnership for LinkedIn?" (not computable: no spend recorded), "Did the Beardo partnership increase attendance?" (association only), "What is the median number of days from opportunity to confirmed?" (it writes and runs a query).
4. **Change the data.** In *Pipeline*, move an open deal to "partner confirmed". The headline numbers, charts, campaign table and copilot answers all change. *Data* shows the differences from the original dataset and has **Reset to the original dataset**. You can also edit any row in *Data > Records*, or use **Import a workbook** to load a changed copy with the same sheets.
5. **Change the constraints.** In *Plan*, set selling weeks to 6 and closers to 2: the binding limit switches from demand to team capacity and the base target drops from ₹27.3L to ₹14.6L. In *Campaigns*, edit the rule thresholds and the verdicts recompute.
6. **Manage execution.** *Work* is the task board with owners, due dates and team load. *Plan > Five bets* holds each bet's owner, budget, test, KPI and thresholds, and logs pilot results.

Changes persist in the browser (reload the page to check). *Data > Export workspace* saves everything to a file; *Restore a workspace* loads it elsewhere. The original workbook is also kept in `data/original/`.

---

## 4. Research and context

**The company.** RISA Labs builds an AI operating system for oncology operations, sold to US cancer clinics, health systems, specialty pharmacies and infusion networks; it announced an $11.1M Series A in January 2026, co-led by Cencora Ventures and Optum Ventures ([press release](https://www.biospace.com/press-releases/risa-labs-closes-11-1m-series-a-to-scale-ai-operating-system-for-oncology-nationwide), [Entrepreneur India](https://india.entrepreneur.com/news-and-trends/healthtech-startup-risa-labs-secures-usd-111-mn-in-funding/501916)). Its control panel, BOSS Console, is described as giving institutions configuration and traceability for audit.

**Why Challenge B.** This is an inference, not something RISA has said. A company selling to institutions lives on a funnel of accounts, meetings, proposals, signatures and collections, and sponsorship is the closest campus analogue to that. The product's two strictest habits come from the same reading: the copilot never states a number it cannot trace to the data, and it never changes a record without a person confirming. I could not find RISA's pricing model or how its growth team is organised.

**Why Chennai.** I volunteered in Saarang's hospitality and PR team in my first year at IIT Madras, so the one large fest I have seen from the inside is a Chennai one. Saarang reports an expected footfall of over 80,000 across five days ([PIB release, January 2026](https://pib.gov.in/PressReleasePage.aspx?PRID=2211817)), so the city has a proven market for fest sponsorship. The dataset shows every signed deal coming through a warm route, and the IIT Madras alumni network is at its densest in Chennai. The trade-off is that fewer national marketing budgets are decided in Chennai than in Mumbai.

**What I saw at Saarang, and how it shapes the plan.** Sponsors there more often offer in-kind support than cash, though cash deals do happen. This is a volunteer's observation, not a figure. It is the reason the target counts cash only, the reason "cash, not in-kind" is a gate before any proposal, and the reason I treat the stretch case's 95% cash share as the hardest number in the model to reach.

**How the dataset maps to the city.** The dataset is fictional and names no city. I treat it as last season at a Chennai campus fest with 2,050 verified external visitors. That is a much smaller fest than Saarang, and the target is sized to the dataset, not to Saarang.

**Outside benchmarks used (two, both flagged).**
- Renewal. A study of more than 5,800 sponsorships models renewal as the measure of sponsor return (Jensen, [arXiv:2305.09473](https://arxiv.org/abs/2305.09473v1)). I use 68% as the stretch renewal rate, my reading of that paper's first-year renewal figure, and 50% as the base because a student team turns over every year. The paper covers large sports properties, not college fests, so I treat 68% as an upper bound and an assumption, not a benchmark for this fest.
- Payment terms. Indian law caps the agreed credit period for payments to micro and small suppliers at 45 days, 15 without a written agreement (MSMED Act, section 15; [Parliament answer](https://eparlib.sansad.in/bitstream/123456789/2982875/1/AU91_b4t7y1.pdf)). A student fest is not such a supplier, so a sponsor's standard vendor terms can be longer. That is the reason Bet 1 writes the terms into the contract. The 30-day lag in the model is my assumption. How sponsors actually pay a student fest, and the GST and TDS treatment of sponsorship receipts, are not modelled and would need the institute's accounts office.

## 5. Data sources and rules

| Source | Used for |
|---|---|
| `data/original/Sponsor_Dataset.xlsx` (supplied) | Everything in the product. Loaded unchanged, including duplicate rows, then cleaned at load. |
| Attendee dataset (supplied) | Three audience facts only: 2,050 verified unique external visitors, the per-campaign attendee summary used for sponsor activations, and ₹2.74L attendee marketing spend. |
| The workbook's own "Read me" and "Field guide" sheets | The counting rules below. They are shown in the app under *Data*. |

Rules the engine applies, all from the workbook's notes:

1. **Duplicates.** Rows repeating a stable ID are import retries and are removed: 953 interaction rows become 950, 434 qualification versions become 433, 230 stage versions become 228.
2. **As-of dates.** A selected date means the end of that day, India time. Later events never count.
3. **History tables hold versions.** A brand's status and a deal's stage are the latest version at the cut-off. Versions are never summed.
4. **Populations stay separate.** Attempts (370), contacts, brands that replied, qualified brands (60), opportunities (58) and confirmed partnerships (24) are different counts.
5. **Reported value is not cash.** The field guide says so. The product adds a collections ledger for receipts and never infers cash from reported value.
6. **Campaign links are observational.** A campaign "sourced" a deal; that is not proof it caused it. Sponsor activations record an association with an attendee campaign, not uplift.

## 6. What last season's data shows (all sourced)

| | |
|---|---|
| Brands worked | 180 (44 through warm routes: introductions, creator referrals, inbound form; 136 cold: email, LinkedIn) |
| Outreach | 370 attempts: 210 first approaches, 160 follow-ups. The follow-ups drew **0** replies. |
| Meetings held | 60 |
| Opportunities | 58; 46 reached proposal; 39 reached negotiation |
| Confirmed partners | 24 (one more was confirmed, then withdrawn). **All 24 came from the 44 warm brands. The 136 cold brands produced 35 positive replies and no partner.** |
| Reported value | ₹22.4L: ₹20.0L cash-type from 20 partners, ₹2.4L in-kind from 4 |
| Deal size | Average ₹93,333, range ₹35,000 to ₹2,00,000; every deal closed at 100% of the asking value |
| Speed | Winners were confirmed 5 to 13 days after the opportunity opened (median 10). No deal that sat longer ever signed. |
| Timing | First signature 59 days before the fest, last 10 days before. Share of cash-type value signed at least N days out: 45 days 20.5%, 30 days 59%, 21 days 71%, 15 days 83%, 7 days 100%. |
| Left on the table | 26 open deals worth ₹14.4L, none touched in the final 21 days of the data; 14 of them at proposal or negotiation (₹10.5L). 18 qualified brands never got an opportunity. |
| Who signs | By category (signed of brands): food and beverage 6 of 37, consumer products 5 of 36, mobility 5 of 36, media 4 of 35, education 3 of 35. All 58 opportunities ran through a contact titled Partnerships Manager. |
| Not in the data | Cash received, payment terms, campaign spend, why deals were lost, email opens. |

## 7. The target model (slide 1) and its arithmetic

```
Cash before the fest = partners signed × average deal × cash share × share collected in time
                       + prepaid self-serve packages
```

The model is running code (`src/planner.js`), shown in *Plan > Target model*. Sourced inputs move when the data changes; assumptions are editable.

| Input | Base | Stretch | Basis |
|---|---|---|---|
| Partners to renew | 24 | 24 | Sourced |
| Renewal rate | 50% | 68% | Assumption (section 4) |
| Rescue accounts | 32 | 32 | Sourced: 14 stalled late-stage deals + 18 qualified brands never opened |
| Rescue rate | 20% | 35% | Assumption; no data on reopened deals |
| New warm brands | 36 | 66 | Assumption; last season reached 44 |
| Warm brand to partner | 54.5% | 54.5% | Sourced: 24 of 44 |
| Price change on the average deal | 0% | +20% | Assumption; every deal closed at 100% of the ask, and stretch demand exceeds inventory |
| Cash share of reported value | 89.3% | 95% | Base sourced (₹20.0L of ₹22.4L); stretch assumed |
| Partner slots the fest can deliver | 45 | 45 | Assumption |
| Closers × meetings a week × selling weeks | 3 × 4 × 10 = 120 | 4 × 4 × 10 = 160 | Assumption |
| Meetings per signed deal | 2.5 | 2.5 | Sourced: 60 meetings, 24 partners. Cautious, because it includes meetings with cold brands that never signed. |
| Share of value paid on signing | 60% | 85% | Assumption (Bet 1) |
| Everyone else pays | 30 days after signing | 30 days | Assumption |
| Deals sign earlier than last season by | 0 days | 7 days | Assumption |
| Slippage on cash due | 3% | 3% | Assumption |
| Self-serve packages | 8 × ₹20,000 | 20 × ₹25,000 | Assumption; nothing like it was tried |

**Base, step by step.**
1. Partners: 24 × 50% = 12.0 renewals; 32 × 20% = 6.4 rescues; 36 × 54.5% = 19.6 new warm. Total 38.0. Neither limit binds (45 slots; 120 meetings ÷ 2.5 = 48 partners).
2. Reported value: 38.04 × ₹93,333 = ₹35.5L. Cash-type: × 89.3% = ₹31.7L.
3. Share collected in time: 60% pays on signing. The other 40% pays 30 days after signing, and on last season's signing dates only 59% of value was signed 30 or more days out. So (0.60 + 0.40 × 0.59) × 0.97 = **81.1%**. Without advance terms it would be 0.59 × 0.97 = 57.2%.
4. Cash from partners: ₹31.7L × 81.1% = ₹25.7L. Plus self-serve ₹1.6L. **Total ₹27.3L**, 1.37 times the cash-type value signed last season.

**Stretch, step by step.**
1. Demand: 24 × 68% = 16.3; 32 × 35% = 11.2; 66 × 54.5% = 36.0. Total 63.5, **capped at 45 by inventory** (team capacity allows 64).
2. Reported value: 45 × ₹1,12,000 = ₹50.4L. Cash-type at 95% = ₹47.9L.
3. Share collected: deals sign 7 days earlier, so the test is 23 days out, where last season's curve gives 71%. (0.85 + 0.15 × 0.71) × 0.97 = **92.8%**.
4. ₹47.9L × 92.8% = ₹44.4L. Plus self-serve ₹5.0L. **Total ₹49.4L**, 2.47 times last season.

**Funnel counts on slide 1.** Brands worked = renewals + rescues + new warm brands (92 base, 122 stretch). Meetings = partners × 2.5 (95, 113). Proposals = one for every renewal and rescue account plus new warm brands at last season's 25 proposals per 44 warm brands (76, 94). Proposal-to-signature is therefore 50% in base, against 52% last season (24 of 46).

**Checks.** Base uses 95 of 120 meeting slots and 38 of 45 partner slots. Reported value per verified visitor rises from ₹1,093 to ₹1,732 (stretch ₹2,459): the stretch asks sponsors to pay more than twice as much per visitor, which is why it leans on price and terms and should be read as a ceiling.

**Sensitivity (base, each input moved ±20%, total swing).** New warm brands ₹5.3L; renewal rate ₹3.2L; payment lag ₹3.1L; share paid on signing ₹3.0L; rescue rate ₹1.7L; partner slots ₹1.4L; self-serve units ₹0.6L. The plan is most exposed to how many warm introductions it can generate, which is why that bet gets the most people.

**A changed constraint.** With 6 selling weeks and 2 closers, capacity is 48 meetings, team capacity becomes the binding limit, and base falls to 19.2 partners and ₹14.6L. The copilot runs this on request (`run_plan`).

## 8. The five bets and how they are ranked (slide 2)

**Score = base cash added (₹ lakh) × confidence ÷ person-weeks.** Cash added comes from an additive split of the target, so the five rows sum to the target and nothing is counted twice: renewals, rescues and new warm deals are valued at last season's price and at net-30 collection (57.2%); cash-first terms is the extra collected because of the terms (₹31.7L × (81.1% − 57.2%)); price and mix is the extra from the stretch price and cash share; self-serve is prepaid. Confidence is my judgement: 0.6 to 0.7 where last season's data shows the mechanism, 0.25 to 0.3 where nothing has been tested.

| # | Bet (the step it reverses) | Base | Stretch | Confidence | Person-weeks | Budget | Score | Call |
|---|---|---|---|---|---|---|---|---|
| 1 | Cash-first contracts (terms before deliverables) | ₹7.56L | ₹17.02L | 0.7 | 2 | ₹0 | 2.65 | Double down |
| 2 | Start at the bottom of last season's funnel (old accounts before new) | ₹8.78L | ₹9.30L | 0.6 | 6 | ₹15,000 | 0.88 | Double down |
| 3 | Warm-introduction engine (introduction before pitch) | ₹9.36L | ₹12.16L | 0.7 | 12 | ₹70,000 | 0.55 | Double down |
| 4 | Self-serve menu (price before conversation) | ₹1.60L | ₹5.00L | 0.3 | 3 | ₹8,000 | 0.16 | Pilot first |
| 5 | Category auction with a closing date (deadline before chase) | ₹0 | ₹5.94L | 0.25 | 3 | ₹0 | 0.00 | Deprioritise |
| | **Total** | **₹27.30L** | **₹49.42L** | | **26** | **₹93,000** | | |

Budget lines are my own estimates, not quotes: Bet 2, printed results reports and two partner visits; Bet 3, one alumni and partner evening plus thank-you gifts for connectors; Bet 4, a payment-gateway account and a one-page site.

**Dependencies and overlap.** Bet 1 ranks first on leverage, not size: it only moves money that bets 2 and 3 sign. Bets 2 and 3 share the same closers and the 120 meeting slots. Bet 4 is priced below the smallest partnership signed (₹35,000) so it cannot undercut one. Bet 5 excludes renewing partners, because a price fight with them would put Bet 2 at risk.

**Rejected.** More cold volume (322 approaches and 160 unanswered follow-ups signed nobody). A title-sponsor hunt (the largest deal was ₹2L and nothing in the data shows a bigger buyer). Counting in-kind support toward the target (₹2.4L last season paid no vendor).

## 9. Knowing what is working (slide 3)

Each bet has one KPI, a scale line, a stop line and a minimum sample. No verdict is given below the minimum; at or above the scale line the verdict is *scale*; below the stop line it is *stop*; otherwise *change*. Each outcome has an action agreed in advance. All of it is editable under *Plan > Five bets*.

| Bet | KPI | Scale at | Stop below | Minimum sample |
|---|---|---|---|---|
| 1 | Cash received ÷ confirmed cash-type value | 70% | 40% | 5 cash deals |
| 2 | Open deals that moved in the last 14 days | 70% | 40% | 5 open deals |
| 3 | Introductions and inbound enquiries per week (last 14 days) | 8 | 4 | 14 days of activity |
| 4 | Paid checkouts in the pilot (typed in) | 6 | 2 | 30 brands sent the menu |
| 5 | Bidders in the pilot category (typed in) | 3 | 2 | 10 brands invited |

**Campaign rules** (*Campaigns*, thresholds editable). Early signals: positive replies per first approach (scale at 50%, stop below 15%) and brands reaching a meeting (40%, 10%), each after 10 cases. Outcome signal: win rate on opportunities at least 14 days old (50%, 20%), once there are 5; when it exists, it decides. A campaign with good early signals and no outcomes yet is marked "promising, unproven", meaning scale in a small batch.

**Replaying the rule on last season.** On 24 January 2025, 78 days before the fest, Brand Discovery Email had 11 first approaches, 1 reply and no positive reply. The rule says stop. The team sent another 213 emails (95% of the campaign's 224), and the campaign ended with 14 positive replies and no partner. Drag the date ruler to that day to see it.

## 10. How the product is built

A single page (`index.html`, about 2.7 MB, self-contained) and one serverless function.

| File | Role |
|---|---|
| `src/engine.js` | All analytics as pure functions: de-duplication, as-of snapshots, funnel, campaign metrics, rule verdicts, cash ledger, projection, data-quality checks. The dashboard, the SQL layer and the copilot all call this one engine, so they cannot disagree. |
| `src/planner.js` | The target model in section 7. |
| `src/store.js` | State, edits, the audit log, persistence to the browser, export and import, reset to the original data. Edits to deal stages are added as new history versions, the way the source data records them. |
| `src/sqlLayer.js` | An in-browser SQLite database rebuilt for the selected date, used by the query console and the copilot. Read-only: one SELECT at a time. |
| `src/importer.js` | Reads a workbook with the same sheets, so changed data can be loaded. |
| `src/ai/` | The copilot: standing instructions (`prompt.js`), ten tools (`tools.js`), and the tool-calling loop for three connections (`agent.js`). |
| `src/ui/` | Screens: Overview, Campaigns, Pipeline, Plan, Work, Data, the date ruler and the copilot panel. Preact, no framework build step beyond bundling. |
| `api/llm.js` | The proxy that keeps the model key on the server. It asks the model for a low reasoning level (`LLM_THINKING`, default `low`), cuts off any attempt that runs long, and falls back to the next model, so a slow model produces a clear message instead of a host timeout. |
| `scripts/` | `build_seed.py` turns the workbook into `data/seed.json`; `reference.py` is an independent pandas calculation used by the tests; `build.mjs` bundles the page. |

**How the copilot stays grounded.**
- With every question it receives a snapshot computed by the engine for the date on screen, and it has tools for anything else: `get_overview`, `get_campaigns`, `get_pipeline_issues`, `compare_dates`, `get_projection`, `run_plan`, `describe_data`, and `run_sql` for questions nobody anticipated. Numbers come from those results, not from the model's memory. The evidence behind each answer can be expanded, including any SQL it ran.
- Its instructions list what the data cannot answer (cash, cost, causation, anything not recorded) and separate three kinds of information: source data, things the team entered in the app, and assumptions.
- `propose_task` and `propose_campaign_decision` only draw a card. The card is editable, and nothing is written until a person presses Confirm. Confirmed changes appear in the change log, recorded as "copilot, confirmed by you".
- Nothing about the answers is hardcoded: change the data, the date or the thresholds and the answers change.

## 11. Tools used, and what was reused, modified and verified

**AI assistance.** I built this with Claude (Anthropic), model Claude Fable 5.2, in the Claude app on the Max plan. Claude wrote the code, did the data analysis, and wrote the first drafts of the slides and this README. I did not write the code by hand.

**What I contributed.**
- *The brief and the standards.* I set the working rules Claude followed: diagnose what the task tests before solving it, never invent a fact, label every assumption, and keep to the format limits. I also asked for an unconventional answer that challenges the usual order of work, which is where the "run the funnel backwards" framing of the five bets comes from.
- *Ground truth from Saarang.* Chennai, and the insistence on cash over in-kind, come from what I saw as a Saarang volunteer (section 4).
- *Review and redesign.* I rejected the first versions of slides 1 and 3 as too dense, and had them rebuilt so that data and assumptions sit in separate columns and each scale, change and stop rule has its own cell.
- *Deployment and live testing.* I set up the repository, the Vercel project and the Gemini key, and tested the copilot on the live link. That testing surfaced a 60-second server timeout that the build tests had missed; the proxy now limits model reasoning and cuts off slow calls (see `api/llm.js`).

**Inside the product.** The deployed copilot uses Google's Gemini API on the free tier, through `api/llm.js`; hosting is Vercel's free plan.

**Libraries, reused as published and unmodified.** Preact 10.29 and htm 3.1 (interface), sql.js 1.17 (SQLite compiled to JavaScript), SheetJS xlsx 0.18.5 (workbook import and export), esbuild 0.25 (bundling), the Archivo typeface from Google Fonts. For testing: Node's test runner, Playwright with Chrome, and pandas for the reference calculation. No starter template and no code from an earlier project.

**Verified, and how.**
- Headline numbers were computed three ways and compared on 17 dates across the season: an independent pandas script, the JavaScript engine, and the SQL layer (`tests/reference.json`, `tests/engine.test.mjs`, `tests/sql.test.mjs`).
- 53 unit tests and 53 browser checks pass. The browser checks cover edits updating the analytics, persistence across a reload, reset to original, confirm-before-save, phone width, and the copilot loop.
- The copilot's instructions and tools were cold-tested on 22 questions, including changed data, a past date, calculations and unanswerable questions, by a separate Claude session given only what the model in the app sees. All answers with a known ground truth matched. The friction it reported was fixed (a date leak in one context block, undefined terms, duplicate task proposals).
- **Gemini, live.** The build environment had no outbound access to Google, so the Gemini wire format was first tested against a local stand-in written from Google's documentation (`tests/mock_llm.mjs`). After deployment I tested the copilot on the live link on 30 November 2026. The first attempt hit Vercel's 60-second function limit; after the proxy fix it answered. I have not measured answer times or run the full 22-question set against Gemini.

## 12. Known limitations

- **One season, small samples.** Every rate rests on 24 deals from one fictional season. The renewal and rescue rates have no data behind them at all. Treat the base as a plan to test in the first three weeks, not a forecast.
- **Cash.** The dataset has no receipts, so last season's collection is unknown and the "share collected in time" is modelled from signing dates and assumed terms. The ledger fixes this going forward only if the team uses it.
- **No spend data.** Cost per meeting and cost per partner stay blank until someone enters spend.
- **Attribution is observational.** Warm routes may convert better because warmer brands choose them, not because the route causes the result.
- **Saved per browser.** Changes live in the browser's storage. There are no accounts and no shared database; two people see the same data only by exporting and importing a workspace file.
- **The copilot depends on an outside model.** Free-tier quotas and model names change, and free-tier answers can be slow: a question that needs several look-ups can take half a minute or more. If the model is unavailable the dashboard still works and the copilot says why.
- **A public link with a server key can be used by anyone who finds it.** The proxy throttles each caller, and the key is on Gemini's free tier with no billing attached, so the worst case is the quota running out. I will rotate the key after the review.
- **The projection for the season in progress is simple:** stage odds on open deals plus the recent rate of new opportunities.
- **The importer expects the supplied workbook's sheet and column names.**
- **Page weight.** The SQLite engine is the plain-JavaScript build, chosen because it runs where WebAssembly is blocked; it makes the page 2.7 MB and the first query slower.
- **Light theme only; built for a laptop.** It works at phone width, densely.
- **Tax and contracts are out of scope.** GST, TDS and the wording of a sponsorship contract need the institute's finance office.
