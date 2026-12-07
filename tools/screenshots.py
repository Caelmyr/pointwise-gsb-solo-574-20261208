#!/usr/bin/env python3
"""Capture verification screenshots of the desk enhancement panel and station."""
import os
from playwright.sync_api import sync_playwright, expect

ROOT = "/workspace"
SHOTS = os.path.join(ROOT, "deliverables", "screenshots")
os.makedirs(SHOTS, exist_ok=True)
EXE = "/opt/pointwise-env/browsers/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell"
BASE = "http://localhost:8000"

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=EXE,
                                 args=["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"])
    page = browser.new_page(viewport={"width": 1440, "height": 1500})

    # Desk: baseline reference -> trial -> strict adoption
    page.goto(f"{BASE}/index.html", wait_until="networkidle")
    page.click("#mount")
    page.click("#full")
    page.click("#wo-trial")
    page.wait_for_selector("#wo-witness-table tbody tr")
    page.select_option("#wo-minvis", "9/32")
    page.fill("#wo-maxdiff", "54")
    page.click("#wo-solve")
    expect(page.locator("#wo-notice")).to_contain_text("54")
    page.wait_for_timeout(400)
    page.screenshot(path=os.path.join(SHOTS, "desk-strict-adoption.png"), full_page=True)
    print("desk screenshot saved")

    # Station: import canonical strict package, complete red station
    sp = browser.new_page(viewport={"width": 1440, "height": 1700})
    sp.goto(f"{BASE}/station.html", wait_until="networkidle")
    sp.evaluate("localStorage.clear()")
    sp.reload(wait_until="networkidle")
    sp.set_input_files("#png-input", f"{ROOT}/deliverables/adopted/glass-sort-adopted-crossing-9-32.png")
    sp.set_input_files("#ticket-input", f"{ROOT}/deliverables/adopted/glass-sort-work-order-crossing.json")
    expect(sp.locator("#pkg-status")).to_contain_text("Package verified", timeout=15000)
    red = sp.locator(".station-card.red")
    red.locator('button[data-read="0"]').click()
    red.locator('button[data-read="1"]').click()
    expect(red.locator(".verdict")).to_have_text("Accepted")
    sp.wait_for_timeout(300)
    sp.screenshot(path=os.path.join(SHOTS, "station-red-accepted.png"), full_page=True)
    print("red station screenshot saved")

    black = sp.locator(".station-card.black")
    black.locator('button[data-read="0"]').click()
    black.locator('button[data-read="1"]').click()
    expect(black.locator(".verdict")).to_have_text("Rejected")
    sp.wait_for_timeout(300)
    sp.screenshot(path=os.path.join(SHOTS, "station-black-rejected.png"), full_page=True)
    print("black station screenshot saved")

    browser.close()
print("screenshots done")
