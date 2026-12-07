# Verification scripts for the Glass Sort stage texture

These scripts are kept outside `src/` and operate on the running homepage.

## Run

```bash
# 1) serve the repo from /workspace (the prescribed command)
python3 -m http.server 8000

# 2) drive the real page with the bundled Playwright/Chromium
PLAYWRIGHT_BROWSERS_PATH=/opt/pointwise-env/browsers python3 -I verify/drive_stage.py

# 3) independently decode the downloaded PNGs (Pillow) and cross-check evidence
PLAYWRIGHT_BROWSERS_PATH=/opt/pointwise-env/browsers python3 -I verify/check_exports.py

# 4) unit tests (original + new stage logic)
node --test --test-reporter=tap test/glass.test.mjs
node --test --test-reporter=tap test/stage.test.mjs
```

`drive_stage.py` writes:

- `../exports/extreme-ticket-N3-left0.png` — N≤3 extreme work order (L=0 compact draft)
- `../exports/extreme-ticket-D0-left-1.png` — D=0 extreme work order (L=−1 symmetric draft)
- `../exports/baseline-adopted-minus1-4x1.png`
- `../exports/board-glass-sort-8x3.png` — preserved old board PNG path
- `../evidence/stage-evidence.json` — full structured session evidence
- `../evidence/stage-*.png`, `shot-*.png` — screenshots
- `../evidence/old-monitor-smoke.txt`

`check_exports.py` writes `../evidence/VERIFICATION-REPORT.md` and exits non-zero on any mismatch.
The last recorded run had **50/50 independent checks passing**, and the Node suites had
**36/36 (glass) + 14/14 (stage) passing**.

`probe_canvas.py` is a one-off probe documenting that Chromium canvas readback of straight RGBA
round-trips through premultiplied 8-bit storage (±1); the authoritative reads therefore use the
losslessly delivered PNG 8-bit RGBA plus the specified source-over formula, and the downloads are
verified byte-for-byte with Pillow.
