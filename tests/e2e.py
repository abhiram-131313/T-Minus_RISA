"""End-to-end test: drives the built app in headless Chrome against a local stand-in for the model API.

Run:  python3 tests/e2e.py            (needs: pip install playwright, and Chrome or `playwright install chromium`)
It starts its own servers on ports 3312/3313/3399 and stops them at the end.
"""
import os, subprocess, sys, time, json, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
CHROME = os.environ.get("CHROME_PATH", "/usr/bin/google-chrome")
APP, APP2, MOCK = 3312, 3313, 3399
results = []


def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(("PASS  " if cond else "FAIL  ") + name + (f"   [{detail}]" if detail and not cond else ""))


def txt(pg, testid):
    return pg.locator(f'[data-testid="{testid}"]').first.inner_text().replace("\n", " ").strip()


def goto(pg, base, route):
    pg.goto(f"{base}#{route}")
    pg.wait_for_selector(f'[data-page="{route}"]')
    pg.wait_for_timeout(250)


def set_asof(pg, date):
    if date == "latest":
        pg.get_by_role("button", name="Latest", exact=True).click()
    else:
        pg.locator('input[aria-label="Pick an as-of date"]').fill(date)
    pg.wait_for_timeout(300)


def ask(pg, question, expect_substring, timeout=20000):
    n = pg.locator('[data-testid="bot-msg"]').count()
    pg.locator('textarea[aria-label="Ask the copilot"]').fill(question)
    pg.locator('[data-testid="send"]').click()
    pg.wait_for_function("n => document.querySelectorAll('[data-testid=bot-msg]').length > n", arg=n, timeout=timeout)
    last = pg.locator('[data-testid="bot-msg"]').last
    body = last.inner_text()
    check(f'copilot answers "{question[:40]}"', expect_substring in body, body[:300])
    return last


procs = []
try:
    env = dict(os.environ)
    procs.append(subprocess.Popen(["node", "tests/mock_llm.mjs", str(MOCK)], cwd=ROOT, env={**env, "MOCK_FIRST_MODEL_DOWN": "1"}, stdout=subprocess.DEVNULL))
    procs.append(subprocess.Popen(["node", "server.mjs", str(APP)], cwd=ROOT, env={**env, "GEMINI_API_KEY": "test-key", "GEMINI_BASE_URL": f"http://localhost:{MOCK}/v1beta/models"}, stdout=subprocess.DEVNULL))
    procs.append(subprocess.Popen(["node", "server.mjs", str(APP2)], cwd=ROOT, env={**env, "LLM_PROVIDER": "openai", "LLM_API_KEY": "test-key", "LLM_BASE_URL": f"http://localhost:{MOCK}/v1", "LLM_MODEL": "any-model"}, stdout=subprocess.DEVNULL))
    time.sleep(1.2)
    base = f"http://localhost:{APP}/"

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROME if Path(CHROME).exists() else None, args=["--no-sandbox"])
        ctx = browser.new_context(viewport={"width": 1500, "height": 950})
        pg = ctx.new_page()
        errors = []
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and "ERR_TUNNEL" not in m.text and "Failed to load resource" not in m.text else None)

        # 1. first load: the original dataset
        goto(pg, base, "overview")
        check("T-minus clock shows days after the fest", txt(pg, "tminus") == "T+8", txt(pg, "tminus"))
        check("qualified brands 60 of 55", txt(pg, "kpi-qualified").startswith("60"), txt(pg, "kpi-qualified"))
        check("confirmed partnerships 24 of 28", txt(pg, "kpi-confirmed").replace(" ", "") == "24of28", txt(pg, "kpi-confirmed"))
        check("reported value Rs 22.4L", "22.4L" in txt(pg, "kpi-value"), txt(pg, "kpi-value"))
        check("cash is 'Not recorded', not zero", txt(pg, "kpi-cash") == "Not recorded", txt(pg, "kpi-cash"))
        check("data notes list the removed import retries", "SI00001" in txt(pg, "data-notes") and "match the original dataset" in txt(pg, "data-notes"))

        # 2. as-of date: later outcomes must not leak into earlier snapshots
        set_asof(pg, "2025-03-15")
        check("as of 15 Mar: T-28", txt(pg, "tminus") == "T–28", txt(pg, "tminus"))
        check("as of 15 Mar: 55 qualified of the revised goal 55", txt(pg, "kpi-qualified").replace(" ", "") == "55of55", txt(pg, "kpi-qualified"))
        check("as of 15 Mar: 17 confirmed of 28", txt(pg, "kpi-confirmed").replace(" ", "") == "17of28", txt(pg, "kpi-confirmed"))
        check("as of 15 Mar: Rs 15.05L reported", "15.05L" in txt(pg, "kpi-value"), txt(pg, "kpi-value"))
        set_asof(pg, "2025-03-14")
        check("as of 14 Mar: goal is still the launch plan (20)", txt(pg, "kpi-confirmed").replace(" ", "") == "17of20", txt(pg, "kpi-confirmed"))
        set_asof(pg, "latest")

        # 3. an edit flows through to analytics
        goto(pg, base, "pipeline")
        row = pg.locator('tr[data-opp="O053"]')
        row.get_by_role("button", name="Move stage").click()
        pg.locator(".modal select").first.select_option("partner_confirmed")
        pg.get_by_role("button", name="Save new version").click()
        pg.wait_for_timeout(400)
        goto(pg, base, "overview")
        check("after confirming O053: 25 confirmed", txt(pg, "kpi-confirmed").replace(" ", "") == "25of28", txt(pg, "kpi-confirmed"))
        check("after confirming O053: Rs 23.3L reported", "23.3L" in txt(pg, "kpi-value"), txt(pg, "kpi-value"))
        set_asof(pg, "2025-04-11")
        check("the new version is not visible in an earlier snapshot", txt(pg, "kpi-confirmed").replace(" ", "") == "24of28", txt(pg, "kpi-confirmed"))
        set_asof(pg, "latest")

        # 4. collections ledger: cash appears only once a receipt is logged
        goto(pg, base, "pipeline")
        pg.get_by_role("tab", name="Collections").click()
        pg.locator('[data-testid="collections-table"] tbody tr').first.get_by_role("button", name="Receipt").click()
        pg.locator('.modal input[type="number"]').fill("120000")
        pg.get_by_role("button", name="Save entry").click()
        pg.wait_for_timeout(300)
        check("ledger shows Rs 1.2L received", "1.2L" in txt(pg, "cash-received"), txt(pg, "cash-received"))
        goto(pg, base, "overview")
        check("overview cash tile now shows the receipt", txt(pg, "kpi-cash").startswith("₹1.2L"), txt(pg, "kpi-cash"))

        # 5. insight to action without the copilot
        pg.locator('[data-testid="alerts"] .alert').first.get_by_role("button", name="Add task").click()
        goto(pg, base, "work")
        check("rule alert became a task on the board", pg.locator('[data-testid="board"] .card').count() == 9, str(pg.locator('[data-testid="board"] .card').count()))
        card = pg.locator('[data-testid="board"] .card').first
        card.locator("select").select_option("doing")
        pg.wait_for_timeout(200)
        check("task moved to Doing", pg.locator('[data-col="doing"] .card').count() == 1)

        # 6. persistence: reload keeps everything
        pg.wait_for_timeout(500)
        pg.reload(); pg.wait_for_selector('[data-page="work"]'); pg.wait_for_timeout(500)
        check("after reload: tasks kept", pg.locator('[data-testid="board"] .card').count() == 9 and pg.locator('[data-col="doing"] .card').count() == 1)
        check("after reload: change log kept", "Evergreen Living" in txt(pg, "audit"), txt(pg, "audit")[:200])
        goto(pg, base, "overview")
        check("after reload: edit kept (25 confirmed)", txt(pg, "kpi-confirmed").replace(" ", "") == "25of28", txt(pg, "kpi-confirmed"))

        # 7. data screen: diff from original, cell edit, SQL console
        goto(pg, base, "data")
        check("diff from the original lists the added history row", "opportunity history" in txt(pg, "diff-table"), txt(pg, "diff-table"))
        pg.locator('select[aria-label="Table"]').select_option("targets")
        pg.wait_for_timeout(200)
        cell = pg.locator('[data-testid="data-table"] tbody tr').nth(1).locator("input.cell-edit").nth(1)
        cell.fill("30"); cell.press("Enter"); pg.wait_for_timeout(300)
        pg.locator('[data-testid="run-sql"]').click()
        pg.wait_for_selector('[data-testid="sql-result"]')
        check("SQL console returns campaign rows", pg.locator('[data-testid="sql-result"] tbody tr').count() == 6)
        pg.locator('textarea[aria-label="SQL query"]').fill("DELETE FROM brands")
        pg.locator('[data-testid="run-sql"]').click(); pg.wait_for_selector('[data-testid="sql-error"]')
        check("SQL console refuses writes", "read-only" in txt(pg, "sql-error"), txt(pg, "sql-error"))
        goto(pg, base, "overview")
        check("edited target shows on the overview (goal 30)", txt(pg, "kpi-confirmed").replace(" ", "") == "25of30", txt(pg, "kpi-confirmed"))

        # 8. copilot through the server proxy and the stand-in model
        check("copilot found the server-side model", "via this app's server" in txt(pg, "provider"), txt(pg, "provider"))
        m = ask(pg, "How much cash have we collected?", "returned 1 receipts")
        check("answer carries an evidence trail with the SQL", "run_sql" in m.inner_text() and m.locator("details.evidence pre").count() >= 1)
        m = ask(pg, "Create a task for the top stalled deal", "waiting for your confirmation")
        check("a proposal card is shown, nothing saved yet", m.locator(".proposal").count() == 1 and "Confirm and add" in m.inner_text())
        before = pg.evaluate("() => window.__tminus.store.state.app.tasks.length")
        m.get_by_role("button", name="Confirm and add").click(); pg.wait_for_timeout(300)
        after = pg.evaluate("() => window.__tminus.store.state.app.tasks.length")
        check("task saved only after confirmation", after == before + 1, f"{before}->{after}")
        t = pg.evaluate("() => window.__tminus.store.state.app.tasks[0]")
        check("confirmed task has the owner, link and source", t["owner_id"] == "T05" and t["linked_id"] == "O053" and t["source"] == "copilot", json.dumps(t)[:200])
        a = pg.evaluate("() => window.__tminus.store.state.app.audit[0]")
        check("audit log records who confirmed it", a["actor"] == "copilot, confirmed by you", a["actor"])
        ask(pg, "Do this in two steps please", "Two look-ups done. Confirmed partnerships: 25")
        ask(pg, "Where do we stand?", "data received")
        log = json.loads(urllib.request.urlopen(f"http://localhost:{MOCK}/__log").read())
        gem = [e for e in log if e["api"] == "gemini"]
        check("server fell back to the next model when the first was unavailable", gem[0]["model"] == "gemini-3.5-flash" and gem[1]["model"] == "gemini-2.5-flash", str([e["model"] for e in gem[:4]]))
        check("the turn stayed on one model after the fallback", all(e["model"] == "gemini-2.5-flash" for e in gem[1:3]), str([e["model"] for e in gem[:4]]))
        check("requests carry the system prompt and all tools", all(e["hasSystem"] and e["tools"] == 10 for e in gem), str(gem[0]))

        # 9. import the original workbook through the file picker, then reset
        goto(pg, base, "data")
        pg.locator('[data-testid="import-xlsx"]').set_input_files(str(ROOT / "data/original/Sponsor_Dataset.xlsx"))
        pg.wait_for_timeout(1200)
        check("workbook import reports what it loaded", "Loaded Sponsor_Dataset.xlsx" in pg.locator(".page").inner_text() and "6 duplicate rows removed" in pg.locator(".page").inner_text())
        goto(pg, base, "overview")
        check("after re-import: back to 24 of 28", txt(pg, "kpi-confirmed").replace(" ", "") == "24of28", txt(pg, "kpi-confirmed"))
        goto(pg, base, "data")
        pg.locator('[data-testid="reset"]').click(); pg.locator('[data-testid="confirm-reset"]').click(); pg.wait_for_timeout(500)
        check("reset: no differences from the original", pg.locator('[data-testid="diff-none"]').count() == 1)
        goto(pg, base, "overview")
        check("reset: cash is 'Not recorded' again", txt(pg, "kpi-cash") == "Not recorded", txt(pg, "kpi-cash"))

        # 10. plan screen numbers
        goto(pg, base, "plan")
        pg.get_by_role("tab", name="Target model").click(); pg.wait_for_timeout(300)
        check("plan base case is Rs 27.3L", txt(pg, "plan-cash") == "₹27.3L", txt(pg, "plan-cash"))
        check("plan shows the funnel it needs", "92 brands worked, 95 meetings, 76 proposals, 38 partners signed" in txt(pg, "plan-funnel"), txt(pg, "plan-funnel"))
        pg.get_by_role("button", name="Stretch", exact=True).click(); pg.wait_for_timeout(300)
        check("plan stretch case is Rs 49.42L", txt(pg, "plan-cash") == "₹49.42L", txt(pg, "plan-cash"))
        check("no script errors during the run", not errors, "; ".join(errors[:3]))

        # 11. OpenAI-compatible provider path
        pg2 = ctx.new_page()
        goto(pg2, f"http://localhost:{APP2}/", "overview")
        pg2.wait_for_timeout(600)
        ask(pg2, "Compare the campaign results", "OpenAI-style answer after tool")

        # 12a. hosted-viewer path: a stand-in for claude.use("sample") that enforces the documented contract
        hosted = browser.new_context(viewport={"width": 1500, "height": 950})
        hosted.add_init_script("""
        window.claude = { use: async (name) => {
          if (name !== 'sample') return null;
          const sample = async (input, options = {}) => {
            if (!Array.isArray(input) || input[0].role !== 'user' || input[input.length - 1].role !== 'user') throw { code: 'invalid_request', message: 'turns must start and end on user' };
            if (options.tools && 'cache' in options && options.cache !== false) throw { code: 'invalid_request', message: 'cache passed with tools' };
            for (const t of options.tools || []) if (!/^[A-Za-z0-9_-]{1,128}$/.test(t.name) || !t.description || t.description.length > 1024 || JSON.stringify(t.inputSchema || {}).length > 4096 || (t.inputSchema && t.inputSchema.type !== 'object')) throw { code: 'invalid_request', message: 'bad tool ' + t.name };
            const tool = options.tools.find((t) => t.name === 'get_campaigns');
            const out = await tool.execute({}, { signal: new AbortController().signal });
            if (JSON.stringify(out).length > 32768) throw { code: 'invalid_request', message: 'tool result too large' };
            const text = 'Claude stand-in: ' + out.campaigns.length + ' campaigns read. Rules seen: ' + (input[0].content.includes('GROUND RULES') ? 'yes' : 'no') + '. Tools offered: ' + options.tools.length;
            if (options.onText) options.onText({ text, delta: text });
            return { text, truncated: false, modelTierApplied: 'default' };
          };
          sample.limits = async () => ({ maxPromptBytes: 262144, tools: { maxCount: 16 } });
          return sample;
        } };
        """)
        ph = hosted.new_page(); goto(ph, base, "overview"); ph.wait_for_timeout(700)
        check("hosted viewer: the page uses Claude when it is offered", "Claude (runs inside this page)" in txt(ph, "provider"), txt(ph, "provider"))
        ask(ph, "Which campaigns are working?", "6 campaigns read. Rules seen: yes. Tools offered: 10")

        # 12b. opened straight from disk (no server): everything but the copilot works
        local = browser.new_context(viewport={"width": 1500, "height": 950})
        pl = local.new_page(); pl.goto((ROOT / "index.html").as_uri() + "#overview"); pl.wait_for_selector('[data-page="overview"]'); pl.wait_for_timeout(800)
        check("opened from disk: dashboard renders the dataset", txt(pl, "kpi-confirmed").replace(" ", "") == "24of28", txt(pl, "kpi-confirmed"))
        check("opened from disk: copilot explains it needs a model", "Not connected" in txt(pl, "provider"), txt(pl, "provider"))

        # 12. narrow screen
        small = browser.new_context(viewport={"width": 390, "height": 800})
        ps = small.new_page(); goto(ps, base, "overview"); ps.wait_for_timeout(500)
        overflow = ps.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        check("phone width: the page does not scroll sideways", overflow <= 1, str(overflow))
        check("phone width: copilot starts closed", ps.locator('[data-testid="copilot"]').count() == 0)
        browser.close()
finally:
    for pr in procs:
        pr.terminate()

failed = [r for r in results if not r[1]]
print(f"\n{len(results) - len(failed)} of {len(results)} checks passed")
sys.exit(1 if failed else 0)
