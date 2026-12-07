#!/usr/bin/env python3
"""Real-browser end-to-end check for the Glass Sort enhancement task.

Drives the served app (python3 -m http.server 8000) with the bundled
chrome-headless-shell:
  1. Desk: Crossing -> Mount -> Draw full reference -> Export baseline PNG
  2. First trial Amber=3/4 and the exact anchor pixels/weights
  3. Default ticket solve/adopt (Pareto 45/3-16 + 54/9-32), preview the other
     real image without replacing adoption, export ticket + adopted PNG
  4. Strict 9/32 + d54 adopt; d53 infeasible keeps the previous piece
  5. Independent station imports the browser-downloaded PNG + ticket, verifies
     identity, reads red (44/44 accept) and black (52/44 reject), persists the
     first point across reload and continues the second, and isolates a
     different imported piece.

Run with:
  LD_LIBRARY_PATH=/opt/pointwise-env/libs/usr/lib/x86_64-linux-gnu:... \
  PYTHONPATH=/opt/pointwise-env/site-packages python3 tools/e2e_check.py
"""
import json
import os
import sys
import time

from playwright.sync_api import sync_playwright, expect

ROOT = "/workspace"
DL = os.path.join(ROOT, "deliverables", "browser-downloads")
os.makedirs(DL, exist_ok=True)
EXE = "/opt/pointwise-env/browsers/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell"
BASE = "http://localhost:8000"

checks = []
console_errors = []
page_errors = []


def check(name, condition, detail=""):
    checks.append({"name": name, "ok": bool(condition), "detail": str(detail)})
    print(f"[{'PASS' if condition else 'FAIL'}] {name} {('- ' + str(detail)) if detail else ''}")
    if not condition:
        raise AssertionError(f"Check failed: {name} {detail}")


def save_download(download, filename):
    path = os.path.join(DL, filename)
    download.save_as(path)
    print(f"  saved download -> {path} ({os.path.getsize(path)} bytes)")
    return path


def run():
    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path=EXE,
            args=["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"],
        )
        context = browser.new_context(accept_downloads=True, viewport={"width": 1400, "height": 1100})
        context.on("page", lambda page: page.on("pageerror", lambda err: page_errors.append(str(err))))
        page = context.new_page()
        page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
        page.on("pageerror", lambda err: page_errors.append(str(err)))

        # ------------------------------------------------------------------
        # Desk: baseline sequence from the brief
        # ------------------------------------------------------------------
        page.goto(f"{BASE}/index.html", wait_until="networkidle")
        expect(page.locator("#source")).to_contain_text("Crossing")
        page.select_option("#stock", "Crossing")
        page.click("#mount")
        page.click("#full")
        expect(page.locator("#comparison")).to_contain_text("Maximum ΔRGB 0")
        check("desk: full reference drawn with zero error", "Maximum ΔRGB 0" in page.inner_text("#comparison"))

        with page.expect_download() as di:
            page.click("#png")
        baseline_png = save_download(di.value, "browser-baseline-reference.png")

        # Baseline witness table shows all-half weights 1/2 and 1/8.
        page.wait_for_selector("#wo-witness-table tbody tr")
        wrows = page.locator("#wo-witness-table tbody tr")
        check("desk: baseline witness rows render", wrows.count() == 2, wrows.count())
        w1_text = wrows.nth(0).inner_text()
        w2_text = wrows.nth(1).inner_text()
        check("desk: baseline (1,1) RGBA 156,75,103,223", "156, 75, 103, 223" in w1_text, w1_text.replace("\n", " | "))
        check("desk: baseline (6,1) RGBA 67,162,136,223", "67, 162, 136, 223" in w2_text, w2_text.replace("\n", " | "))

        # ------------------------------------------------------------------
        # First new action: Amber 3/4 only
        # ------------------------------------------------------------------
        page.click("#wo-trial")
        expect(page.locator("#wo-notice")).to_contain_text("3/16")
        notice = page.inner_text("#wo-notice")
        check("trial: notice reports weights and anchor colors",
              "3/4" in notice and "3/16" in notice and "201, 52, 65, 239" in notice and "78, 153, 129, 239" in notice,
              notice)
        w1_text = wrows.nth(0).inner_text()
        w2_text = wrows.nth(1).inner_text()
        check("trial: witness (1,1) shows coefficient 3/4 and [201,52,65,239]",
              "3/4" in w1_text and "201, 52, 65, 239" in w1_text, w1_text.replace("\n", " | "))
        check("trial: witness (6,1) shows coefficient 3/16 and [78,153,129,239]",
              "3/16" in w2_text and "78, 153, 129, 239" in w2_text, w2_text.replace("\n", " | "))

        # Contributions grid: 24 pixel cells, witness cells highlighted.
        contrib_cells = page.locator("#contributions .contrib-cell")
        check("trial: all 24 pixels show three contribution rows", contrib_cells.count() == 24, contrib_cells.count())
        check("trial: two witness cells highlighted", page.locator("#contributions .contrib-cell.witness").count() == 2)

        # ------------------------------------------------------------------
        # Default ticket solve + auto adoption (45, 3/16)
        # ------------------------------------------------------------------
        page.select_option("#wo-minvis", "3/16")
        page.fill("#wo-alpha-lo", "224")
        page.fill("#wo-alpha-hi", "245")
        page.fill("#wo-maxdiff", "60")
        page.click("#wo-solve")
        expect(page.locator("#wo-notice")).to_contain_text("系统自行采用")
        notice = page.inner_text("#wo-notice")
        check("default ticket: adopts (45, 3/16) trial triple",
              "Amber 3/4" in notice and "Teal 1/2" in notice and "Violet 1/2" in notice
              and "45" in notice and "3/16" in notice and "2 件" in notice, notice)
        adopted_op = page.evaluate("window.glassSort.state.enhancement.opacities")
        check("default ticket: live state opacities are the 45 piece",
              adopted_op == {"Amber": "3/4", "Teal": "1/2", "Violet": "1/2"}, adopted_op)
        cand_rows = page.locator("#wo-candidate-table tbody tr")
        check("default ticket: two feasible Pareto candidate rows", cand_rows.count() == 2, cand_rows.count())
        table_text = page.locator("#wo-candidate-table").inner_text()
        check("default ticket: table lists (54, 9/32) alternative", "54" in table_text and "9/32" in table_text)
        check("default ticket: current adoption badged", page.locator("#wo-candidate-table .badge.adopted").count() == 1)

        with page.expect_download() as di:
            page.click("#wo-export-ticket")
        default_ticket_path = save_download(di.value, "browser-work-order-default.json")
        with page.expect_download() as di:
            page.click("#wo-export-png")
        default_png_path = save_download(di.value, "browser-adopted-default-45.png")

        # View the other real image (54/9-32) without replacing adoption.
        alt_row = cand_rows.nth(1)
        alt_row.locator("button:has-text('View real image')").click()
        expect(page.locator("#alternative-caption")).to_contain_text("Preview only")
        caption = page.inner_text("#alternative-caption")
        check("alternative preview: caption shows 54 and 9/32", "54" in caption and "9/32" in caption, caption)
        non_blank = page.evaluate(
            """() => {
              const c = document.getElementById('alternative');
              const d = c.getContext('2d').getImageData(0,0,c.width,c.height).data;
              let n = 0; for (let i=3;i<d.length;i+=4) if (d[i] !== 0) n++;
              return n;
            }""")
        check("alternative preview: canvas holds the real 8x3 render", non_blank == 24, f"opaque-ish alpha pixels={non_blank}")
        kept_op = page.evaluate("window.glassSort.state.enhancement.opacities")
        check("alternative preview: does not replace current adoption",
              kept_op == {"Amber": "3/4", "Teal": "1/2", "Violet": "1/2"}, kept_op)

        # ------------------------------------------------------------------
        # Strict ticket: 9/32 floor, d<=54 -> unique strict piece
        # ------------------------------------------------------------------
        page.select_option("#wo-minvis", "9/32")
        page.fill("#wo-maxdiff", "54")
        page.click("#wo-solve")
        expect(page.locator("#wo-notice")).to_contain_text("Amber 3/4")
        notice = page.inner_text("#wo-notice")
        check("strict ticket: adopts {A3/4,T1/4,V1/2} at (54, 9/32)",
              "Teal 1/4" in notice and "Violet 1/2" in notice and "54" in notice and "9/32" in notice
              and "可行 1 组" in notice, notice)
        strict_op = page.evaluate("window.glassSort.state.enhancement.opacities")
        check("strict ticket: live state is the strict triple",
              strict_op == {"Amber": "3/4", "Teal": "1/4", "Violet": "1/2"}, strict_op)
        check("strict ticket: exactly one candidate row",
              page.locator("#wo-candidate-table tbody tr").count() == 1)
        strict_id_before = page.evaluate("window.glassSort.state.rendered.id")

        with page.expect_download() as di:
            page.click("#wo-export-ticket")
        strict_ticket_path = save_download(di.value, "browser-work-order-strict.json")
        with page.expect_download() as di:
            page.click("#wo-export-png")
        strict_png_path = save_download(di.value, "browser-adopted-strict932.png")

        # Tighten to 53 -> no solution -> previous strict piece retained.
        page.fill("#wo-maxdiff", "53")
        page.click("#wo-solve")
        expect(page.locator("#wo-notice")).to_contain_text("无可行设置")
        notice = page.inner_text("#wo-notice")
        check("d53: reports infeasible and keeps previous piece",
              "保留上一张成件" in notice and strict_id_before in notice, notice)
        strict_op_after = page.evaluate("window.glassSort.state.enhancement.opacities")
        strict_id_after = page.evaluate("window.glassSort.state.rendered.id")
        check("d53: state still holds the strict adopted board",
              strict_op_after == strict_op and strict_id_after == strict_id_before,
              f"{strict_op_after} {strict_id_after}")
        check("d53: candidate table cleared", page.locator("#wo-candidate-table tbody tr").count() == 0)

        # Original full reference and single-order board remain usable.
        page.click("#full")
        expect(page.locator("#comparison")).to_contain_text("Maximum ΔRGB 0")
        page.select_option("#order", "0")
        page.click("#print")
        expect(page.locator("#comparison")).to_contain_text("Maximum ΔRGB")
        check("desk: legacy Draw order still works after enhancement",
              "different pixels" in page.inner_text("#comparison"))

        # ------------------------------------------------------------------
        # Independent station: import the browser-downloaded strict files
        # ------------------------------------------------------------------
        station = context.new_page()
        station.on("console", lambda msg: console_errors.append(f"[station] {msg.text}") if msg.type == "error" else None)
        station.on("pageerror", lambda err: page_errors.append(f"[station] {err}"))
        station.goto(f"{BASE}/station.html", wait_until="networkidle")
        station.evaluate("localStorage.clear()")
        station.reload(wait_until="networkidle")
        station.set_input_files("#png-input", strict_png_path)
        station.set_input_files("#ticket-input", strict_ticket_path)
        expect(station.locator("#pkg-status")).to_contain_text("Package verified", timeout=15000)
        ok_checks = station.locator("#identity-checks li.ok").count()
        bad_checks = station.locator("#identity-checks li.bad").count()
        check("station: all 11 identity/hard-line checks pass from browser downloads", ok_checks == 11 and bad_checks == 0,
              f"ok={ok_checks} bad={bad_checks}")
        verified = station.evaluate("window.glassStation.state.verification.ok")
        check("station: verification flag true", verified is True)

        red_card = station.locator(".station-card.red")
        black_card = station.locator(".station-card.black")

        # Red station: first witness only, then reload + reimport to continue.
        red_card.locator('button[data-read="0"]').click()
        expect(red_card.locator(".read-row").nth(0).locator(".read-line")).to_contain_text("Δmax 44")
        red_line0 = red_card.locator(".read-row").nth(0).inner_text()
        check("station red point1: display RGB [212,42,57] vs ref [168,66,90]",
              "212, 42, 57" in red_line0 and "168, 66, 90" in red_line0 and "RGBA [207, 46, 63, 231]" in red_line0,
              red_line0.replace("\n", " | "))
        p1_button = red_card.locator('button[data-read="1"]')
        check("station red: second read becomes enabled after first point is saved", p1_button.is_disabled() is False)
        ls_after_p0 = station.evaluate("localStorage.getItem('glass-sort.station-ledger.v1')")
        check("station: first evidence persisted to localStorage", ls_after_p0 and '"0"' in ls_after_p0)

        # Reopen the station and re-import the same files.
        station.reload(wait_until="networkidle")
        station.set_input_files("#png-input", strict_png_path)
        station.set_input_files("#ticket-input", strict_ticket_path)
        expect(station.locator("#pkg-status")).to_contain_text("Package verified", timeout=15000)
        red_card = station.locator(".station-card.red")
        restored = red_card.locator(".read-row").nth(0).inner_text()
        check("station reopen: first red reading restored from ledger", "Δmax 44" in restored and "212, 42, 57" in restored,
              restored.replace("\n", " | "))
        check("station reopen: second red button now enabled",
              red_card.locator('button[data-read="1"]').is_disabled() is False)
        red_card.locator('button[data-read="1"]').click()
        expect(red_card.locator(".read-row").nth(1).locator(".read-line")).to_contain_text("Δmax 44")
        expect(red_card.locator(".verdict")).to_have_text("Accepted")
        check("station red: both points 44/44 -> Accepted",
              "Δmax 44" in red_card.locator(".read-row").nth(1).inner_text())
        with station.expect_download() as di:
            red_card.locator("button:has-text('Export station receipt')").click()
        save_download(di.value, "browser-red-station-receipt.json")

        # Black station: 52 then 44 -> Rejected.
        black_card.locator('button[data-read="0"]').click()
        expect(black_card.locator(".read-row").nth(0).locator(".read-line")).to_contain_text("Δmax 52")
        black_line0 = black_card.locator(".read-row").nth(0).inner_text()
        check("station black point1: deviation 52 with display [188,42,57]",
              "188, 42, 57" in black_line0 and "136, 66, 90" in black_line0, black_line0.replace("\n", " | "))
        black_card.locator('button[data-read="1"]').click()
        expect(black_card.locator(".read-row").nth(1).locator(".read-line")).to_contain_text("Δmax 44")
        expect(black_card.locator(".verdict")).to_have_text("Rejected")
        with station.expect_download() as di:
            black_card.locator("button:has-text('Export station receipt')").click()
        save_download(di.value, "browser-black-station-receipt.json")
        check("station: red and black sessions coexist under distinct keys",
              station.evaluate("Object.keys(JSON.parse(localStorage.getItem('glass-sort.station-ledger.v1')).sessions).length") == 2)

        # Switch to the different 45 piece + its own record: no borrowed evidence.
        station.set_input_files("#png-input", os.path.join(ROOT, "deliverables/adopted/alternative-maxdiff45-vis3-16.png"))
        station.set_input_files("#ticket-input", os.path.join(ROOT, "deliverables/adopted/glass-sort-work-order-default-3-16.json"))
        expect(station.locator("#pkg-status")).to_contain_text("Package verified", timeout=15000)
        switched_op = station.evaluate("window.glassStation.state.ticket.adopted.opacities")
        check("station switch: default-45 package verified and loaded",
              switched_op == {"Amber": "3/4", "Teal": "1/2", "Violet": "1/2"}, switched_op)
        red_card2 = station.locator(".station-card.red")
        check("station switch: new piece has no restored red reads",
              red_card2.locator(".read-line").count() == 0, red_card2.locator(".read-line").count())
        check("station switch: second read gated again for the new piece",
              red_card2.locator('button[data-read="1"]').is_disabled() is True)
        ledger_view = station.evaluate(
            """() => {
              const s = window.glassStation.state;
              const key = `red|png=${s.pngFingerprint}|ticket=${s.ticketFingerprint}`;
              const sessions = Object.keys(JSON.parse(localStorage.getItem('glass-sort.station-ledger.v1')).sessions);
              return { key, sessions };
            }""")
        check("station switch: new piece key has no ledger session; strict sessions retained",
              ledger_view["key"] not in ledger_view["sessions"] and len(ledger_view["sessions"]) == 2,
              ledger_view)

        # Bundled sample loader over HTTP works too.
        sample_page = context.new_page()
        sample_page.on("pageerror", lambda err: page_errors.append(f"[sample] {err}"))
        sample_page.goto(f"{BASE}/station.html", wait_until="networkidle")
        sample_page.click("#load-sample")
        expect(sample_page.locator("#pkg-status")).to_contain_text("Package verified", timeout=15000)
        check("station sample: bundled adopted sample loads and verifies over HTTP", True)
        sample_page.close()

        browser.close()

    summary = {
        "checks": checks,
        "passed": sum(1 for c in checks if c["ok"]),
        "total": len(checks),
        "consoleErrors": console_errors,
        "pageErrors": page_errors,
        "downloads": sorted(os.listdir(DL)),
    }
    with open(os.path.join(DL, "e2e-summary.json"), "w", encoding="utf-8") as fh:
        json.dump(summary, fh, ensure_ascii=False, indent=2)
    print(f"\nE2E {summary['passed']}/{summary['total']} checks passed")
    if page_errors:
        print("PAGE ERRORS:", page_errors)
        return 2
    if console_errors:
        print("CONSOLE ERRORS:", console_errors)
    return 0 if summary["passed"] == summary["total"] else 1


if __name__ == "__main__":
    try:
        sys.exit(run())
    except Exception as exc:  # noqa: BLE001
        print(f"E2E HARNESS ERROR: {exc}")
        raise
