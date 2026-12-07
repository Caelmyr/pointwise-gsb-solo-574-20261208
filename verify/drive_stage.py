#!/usr/bin/env python3
"""Drive the real Glass Sort homepage through the Stage texture work order.

Runs against `python3 -m http.server 8000` serving /workspace.
Produces downloaded PNGs in /workspace/exports and structured evidence in
/workspace/evidence/stage-evidence.json plus screenshots.
"""
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, "/opt/pointwise-env/site-packages")

from playwright.sync_api import sync_playwright  # noqa: E402

ROOT = Path("/workspace")
EXPORTS = ROOT / "exports"
EVID = ROOT / "evidence"
EXPORTS.mkdir(exist_ok=True)
EVID.mkdir(exist_ok=True)
BASE = "http://127.0.0.1:8000/"

BG_NAMES = {"20,40,80": "blue", "240,80,20": "orange"}


def screen_canvas_pixels(page):
    return page.evaluate(
        """() => {
          const c = document.getElementById('stage-screen');
          const ctx = c.getContext('2d');
          const data = ctx.getImageData(0, 0, c.width, c.height).data;
          const out = [];
          for (let j = 0; j < 4; j++) {
            const x = j * 80 + 40, y = 40; // centre of each 80x80 nearest block
            const i = (y * c.width + x) * 4;
            out.push([data[i], data[i+1], data[i+2], data[i+3]]);
          }
          const thumb = document.getElementById('stage-thumb');
          const td = thumb.getContext('2d').getImageData(0, 0, 4, 1).data;
          const thumbPx = [0,1,2,3].map(j => [td[j*4], td[j*4+1], td[j*4+2], td[j*4+3]]);
          return { screenBlockCentres: out, thumbBacking: thumbPx };
        }"""
    )


def main():
    log = []
    console_errors = []
    page_errors = []
    downloads = []
    evidence = {"steps": [], "downloads": [], "consoleErrors": console_errors, "pageErrors": page_errors}

    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, args=["--no-sandbox"])
        context = browser.new_context(viewport={"width": 1440, "height": 1100}, accept_downloads=True)
        page = context.new_page()
        page.on("console", lambda msg: console_errors.append(f"{msg.type}: {msg.text}") if msg.type == "error" else None)
        page.on("pageerror", lambda err: page_errors.append(str(err)))

        def step(name, **extra):
            snap = page.evaluate("window.GlassSortStage.snapshot()")
            rec = {"step": name, "snapshot": snap}
            rec.update(extra)
            evidence["steps"].append(rec)
            log.append(f"[{name}] adopted={snap['adoptedKey']} order={snap['order']} bg={snap['bg']} changed={snap['lastChange']}")
            print(log[-1])
            return rec

        def click_download(selector, dest_name, timeout=30000):
            with page.expect_download(timeout=timeout) as di:
                page.click(selector)
            dl = di.value
            dest = EXPORTS / dest_name
            dl.save_as(str(dest))
            info = {"selector": selector, "suggested": dl.suggested_filename, "saved": str(dest)}
            downloads.append(info)
            evidence["downloads"].append(info)
            print(f"[download] {dl.suggested_filename} -> {dest}")
            return dest

        page.goto(BASE, wait_until="networkidle")
        page.wait_for_selector("#stage", timeout=10000)
        page.wait_for_function("() => Boolean(window.GlassSortStage)", timeout=10000)
        page.screenshot(path=str(EVID / "00-initial-home.png"), full_page=False)

        # Mandated opening flow: mount Crossing (default stock) then Draw full reference.
        page.select_option("#stock", "Crossing")
        source_before = page.inner_text("#source")
        page.click("#mount")
        page.wait_for_function(
            "prev => document.getElementById('source').textContent !== prev",
            arg=source_before, timeout=10000,
        )
        page.wait_for_function(
            "() => document.getElementById('render-id').textContent === 'No rendered board'",
            timeout=5000,
        )
        page.click("#full")
        page.wait_for_function(
            "() => document.getElementById('render-id').textContent.includes('/1-full')",
            timeout=10000,
        )
        page.wait_for_function(
            "() => document.getElementById('stage-source').textContent.includes('crop y=1')",
            timeout=10000,
        )
        page.wait_for_selector("#stage-drafts .draft-card", timeout=10000)
        step("mount-crossing-full-reference")
        page.screenshot(path=str(EVID / "01-board-and-stage-ready.png"), full_page=True)

        # Baseline work order: N<=4, D<=223 -> system adopts the symmetric L=-1 draft.
        page.click("#ticket-baseline")
        page.wait_for_function("() => document.getElementById('stage').dataset.adopted === 'minus1'", timeout=5000)
        step("ticket-baseline")
        click_download("#stage-export", "baseline-adopted-minus1-4x1.png")
        step("baseline-after-export")

        # Extreme ticket A: N<=3 -> adoption must really swap to L=0 compact draft.
        page.click("#ticket-n3")
        page.wait_for_function("() => document.getElementById('stage').dataset.adopted === 'zero'", timeout=5000)
        n3_rec = step("ticket-n3")
        assert n3_rec["snapshot"]["lastChange"] == {"from": "minus1", "to": "zero"}, n3_rec["snapshot"]["lastChange"]
        click_download("#stage-export", "extreme-ticket-N3-left0.png")
        step("n3-after-export")

        # New evidence per background for the N<=3 film.
        for bg_key in ["20,40,80", "240,80,20"]:
            page.click(f"#bg-{BG_NAMES[bg_key]}")
            page.wait_for_function(f"() => document.getElementById('stage').dataset.bg === '{bg_key}'", timeout=5000)
            page.click("#stage-read")
            page.wait_for_selector('#stage-readings li[data-window="standard"] .badge.match', timeout=10000)
            page.wait_for_function("() => document.getElementById('stage-verdict').textContent.includes('New evidence')", timeout=10000)
            canvas_px = screen_canvas_pixels(page)
            rec = step(f"n3-read-{BG_NAMES[bg_key]}", canvasPixels=canvas_px,
                       readingsText=page.inner_text("#stage-readings"),
                       verdict=page.inner_text("#stage-verdict"),
                       adoption=page.inner_text("#stage-adoption"))
            page.screenshot(path=str(EVID / f"shot-n3-{BG_NAMES[bg_key]}.png"), full_page=False)
            page.locator("#stage").screenshot(path=str(EVID / f"stage-n3-{BG_NAMES[bg_key]}.png"))

        # Extreme ticket B: D=0 -> adoption must really swap back to L=-1 symmetric draft.
        page.click("#ticket-d0")
        page.wait_for_function("() => document.getElementById('stage').dataset.adopted === 'minus1'", timeout=5000)
        d0_rec = step("ticket-d0")
        assert d0_rec["snapshot"]["lastChange"] == {"from": "zero", "to": "minus1"}, d0_rec["snapshot"]["lastChange"]
        click_download("#stage-export", "extreme-ticket-D0-left-1.png")
        step("d0-after-export")

        for bg_key in ["20,40,80", "240,80,20"]:
            page.click(f"#bg-{BG_NAMES[bg_key]}")
            page.wait_for_function(f"() => document.getElementById('stage').dataset.bg === '{bg_key}'", timeout=5000)
            page.click("#stage-read")
            page.wait_for_selector('#stage-readings li[data-window="standard"] .badge.match', timeout=10000)
            page.wait_for_function("() => document.getElementById('stage-verdict').textContent.includes('New evidence')", timeout=10000)
            canvas_px = screen_canvas_pixels(page)
            rec = step(f"d0-read-{BG_NAMES[bg_key]}", canvasPixels=canvas_px,
                       readingsText=page.inner_text("#stage-readings"),
                       verdict=page.inner_text("#stage-verdict"),
                       adoption=page.inner_text("#stage-adoption"))
            page.screenshot(path=str(EVID / f"shot-d0-{BG_NAMES[bg_key]}.png"), full_page=False)
            page.locator("#stage").screenshot(path=str(EVID / f"stage-d0-{BG_NAMES[bg_key]}.png"))

        # Both limits tightened: no solution -> current order cannot export.
        page.click("#ticket-both")
        page.wait_for_function("() => document.getElementById('stage').dataset.adopted === ''", timeout=5000)
        both_rec = step("ticket-both-infeasible")
        assert both_rec["snapshot"]["adoptedKey"] is None
        assert both_rec["snapshot"]["decision"] is None
        assert page.is_disabled("#stage-export")
        adoption_text = page.inner_text("#stage-adoption")
        assert "不能导出" in adoption_text, adoption_text
        evidence["bothAdoptionText"] = adoption_text
        page.screenshot(path=str(EVID / "shot-both-infeasible.png"), full_page=False)

        # Restore the D=0 film on blue background and capture the full page.
        page.click("#ticket-d0")
        page.click("#bg-blue")
        page.click("#stage-read")
        page.wait_for_selector('#stage-readings li[data-window="standard"] .badge.match', timeout=10000)
        page.screenshot(path=str(EVID / "homepage-stage-final.png"), full_page=True)

        # ---- Preservation smoke: original 8x3 board PNG + original monitor ----
        click_download("#png", "board-glass-sort-8x3.png")
        page.select_option("#display", "Verified")
        page.click("#connect")
        page.click("#capture")
        page.wait_for_function("() => document.querySelectorAll('#readings li').length === 1", timeout=5000)
        page.click("#capture")
        page.wait_for_function("() => document.querySelectorAll('#readings li').length === 2", timeout=5000)
        verified_text = page.inner_text("#readings")
        verified_verdict = page.inner_text("#verdict")

        page.select_option("#display", "Covered")
        page.click("#connect")
        page.wait_for_function("() => document.querySelectorAll('#readings li').length === 0", timeout=5000)
        page.click("#capture")
        page.wait_for_function("() => document.querySelectorAll('#readings li').length === 1", timeout=5000)
        page.click("#capture")
        page.wait_for_function("() => document.querySelectorAll('#readings li').length === 2", timeout=5000)
        covered_text = page.inner_text("#readings")
        covered_verdict = page.inner_text("#verdict")
        (EVID / "old-monitor-smoke.txt").write_text(
            f"== Verified verdict: {verified_verdict}\n{verified_text}\n\n== Covered verdict: {covered_verdict}\n{covered_text}\n",
            encoding="utf-8",
        )
        evidence["oldMonitor"] = {"verifiedVerdict": verified_verdict, "verifiedText": verified_text,
                                 "coveredVerdict": covered_verdict, "coveredText": covered_text}
        page.screenshot(path=str(EVID / "shot-old-monitor.png"), full_page=False)

        evidence["log"] = log
        (EVID / "stage-evidence.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding="utf-8")
        browser.close()

    print("DRIVER OK")
    if console_errors or page_errors:
        print("CONSOLE/PAGE ERRORS:", console_errors, page_errors)
        sys.exit(2)


if __name__ == "__main__":
    main()
