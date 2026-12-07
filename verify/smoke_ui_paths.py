#!/usr/bin/env python3
"""Extra UI-path smoke: main Adopt button, per-card adopt/export delegation,
and the impossible order entered through the numeric inputs + main Adopt."""
import sys
from pathlib import Path
sys.path.insert(0, "/opt/pointwise-env/site-packages")
from playwright.sync_api import sync_playwright
from PIL import Image

EVID = Path("/workspace/evidence")
errors = []

with sync_playwright() as pw:
    b = pw.chromium.launch(headless=True, args=["--no-sandbox"])
    pg = b.new_page(accept_downloads=True, viewport={"width": 1440, "height": 1000})
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto("http://127.0.0.1:8000/", wait_until="networkidle")
    pg.click("#mount")
    pg.wait_for_function("() => document.getElementById('render-id').textContent === 'No rendered board'")
    pg.click("#full")
    pg.wait_for_selector("#stage-drafts .draft-card")

    # Main Adopt with default inputs (4 / 223) -> symmetry-first minus1.
    pg.click("#stage-adopt")
    pg.wait_for_function("() => document.getElementById('stage').dataset.adopted === 'minus1'")
    snap = pg.evaluate("window.GlassSortStage.snapshot()")
    assert snap["order"] == {"maxTexels": 4, "maxEndDiff": 223}, snap["order"]
    print("main Adopt baseline ->", pg.get_attribute("#stage", "data-adopted"))

    # Per-card adopt the zero draft (both compliant at baseline), then export
    # through the card's own delegated button.
    pg.click('[data-stage-adopt="zero"]')
    pg.wait_for_function("() => document.getElementById('stage').dataset.adopted === 'zero'")
    with pg.expect_download() as di:
        pg.click('[data-draft="zero"] [data-stage-export="zero"]')
    dl = di.value
    out = Path("/workspace/exports/card-direct-zero.png")
    dl.save_as(str(out))
    im = Image.open(out)
    assert im.size == (4, 1) and im.mode == "RGBA"
    assert [im.getpixel((x, 0)) for x in range(4)] == [(156, 75, 103, 223), (129, 82, 133, 223),
                                                        (70, 140, 155, 223), (0, 0, 0, 0)]
    print("per-card adopt+export zero OK:", dl.suggested_filename, im.size)

    # Enter the impossible limits via the number inputs and press main Adopt.
    pg.fill("#order-n", "3")
    pg.fill("#order-d", "0")
    pg.dispatch_event("#order-n", "change")
    pg.dispatch_event("#order-d", "change")
    pg.click("#stage-adopt")
    pg.wait_for_function("() => document.getElementById('stage').dataset.adopted === ''")
    assert pg.is_disabled("#stage-export")
    txt = pg.inner_text("#stage-adoption")
    assert "不能导出" in txt
    print("main Adopt both-tight -> blocked:", txt[:80])
    pg.locator("#stage").screenshot(path=str(EVID / "smoke-main-adopt-both.png"))

    # Per-card Adopt buttons are disabled for drafts that fail the current order.
    disabled_minus = pg.is_disabled('[data-stage-adopt="minus1"]')
    disabled_zero = pg.is_disabled('[data-stage-adopt="zero"]')
    assert disabled_minus and disabled_zero, (disabled_minus, disabled_zero)
    print("both card Adopt buttons disabled under N<=3,D=0 OK")

    b.close()

assert not errors, errors
print("UI PATH SMOKE OK; page errors:", errors)
