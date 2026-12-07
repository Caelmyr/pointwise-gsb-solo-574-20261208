#!/usr/bin/env python3
"""Independent verification of the Glass Sort stage exports and browser evidence.

Decodes the PNG files actually downloaded from the real homepage with Pillow,
recomputes the coverage map and the background composites from the spec, and
cross-checks the Playwright-captured page readouts and on-screen canvas pixels.
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, "/opt/pointwise-env/site-packages")
from PIL import Image  # noqa: E402

ROOT = Path("/workspace")
EXPORTS = ROOT / "exports"
EVID = ROOT / "evidence"

BG = {"blue": (20, 40, 80), "orange": (240, 80, 20)}
CANON = {
    "extreme-ticket-N3-left0.png": [
        (156, 75, 103, 223), (129, 82, 133, 223), (70, 140, 155, 223), (0, 0, 0, 0)],
    "extreme-ticket-D0-left-1.png": [
        (156, 75, 103, 112), (156, 75, 103, 223), (87, 103, 168, 223), (67, 162, 136, 112)],
    "baseline-adopted-minus1-4x1.png": [
        (156, 75, 103, 112), (156, 75, 103, 223), (87, 103, 168, 223), (67, 162, 136, 112)],
}
DRAFT_OF = {
    "extreme-ticket-N3-left0.png": "zero",
    "extreme-ticket-D0-left-1.png": "minus1",
    "baseline-adopted-minus1-4x1.png": "minus1",
}


def round_half_up(x):
    return int(__import__("math").floor(x + 0.5))


def composite(px, bg):
    chans = list(px[:3])
    a = px[3]
    if a == 0:
        return list(bg)
    if a == 255:
        return chans
    return [round_half_up((chans[k] * a + bg[k] * (255 - a)) / 255) for k in range(3)]


results = []
def check(name, ok, detail=""):
    results.append((name, bool(ok), detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail}")


# 1. Decode and byte-check every stage PNG.
png_pixels = {}
for fname, expected in CANON.items():
    path = EXPORTS / fname
    im = Image.open(path)
    im.load()
    check(f"{fname} is 4x1 RGBA", im.size == (4, 1) and im.mode == "RGBA", f"size={im.size} mode={im.mode} bytes={path.stat().st_size}")
    got = [im.getpixel((x, 0)) for x in range(4)]
    png_pixels[fname] = got
    check(f"{fname} pixels match coverage spec (Math.round convention)", got == expected,
          f"got={got}")
    n = sum(1 for p in got if p[3] > 0)
    d = abs(got[0][3] - got[3][3])
    check(f"{fname} metrics N/D", (n, d) == (3 if DRAFT_OF[fname] == 'zero' else 4,
                                              223 if DRAFT_OF[fname] == 'zero' else 0),
          f"N={n} D={d}")

# Board PNG preservation.
board = Image.open(EXPORTS / "board-glass-sort-8x3.png")
board.load()
check("board-glass-sort-8x3.png is 8x3 RGBA", board.size == (8, 3) and board.mode == "RGBA",
      f"size={board.size} mode={board.mode}")
check("board PNG first row-0 pixel is Crossing x0", board.getpixel((0, 0)) == (156, 75, 103, 223),
      str(board.getpixel((0, 0))))
check("board PNG row y=1 x=5 crop source", board.getpixel((5, 1)) == (67, 162, 136, 223),
      str(board.getpixel((5, 1))))

# 2. Cross-check browser evidence against independent composites of decoded PNGs.
evidence = json.loads((EVID / "stage-evidence.json").read_text(encoding="utf-8"))
read_steps = [s for s in evidence["steps"] if s["step"].startswith(("n3-read-", "d0-read-"))]
check("four background/draft read evidence sets", len(read_steps) == 4, f"count={len(read_steps)}")

for rec in read_steps:
    step = rec["step"]
    draft_key = rec["snapshot"]["adoptedKey"]
    bg_name = step.split("-")[-1]
    bg = BG[bg_name]
    fname = {"zero": "extreme-ticket-N3-left0.png", "minus1": "extreme-ticket-D0-left-1.png"}[draft_key]
    pixels = png_pixels[fname]
    exp_comp = [composite(p, bg) for p in pixels]

    ev = rec["snapshot"]["evidence"]
    reads = {r["window"]: r for r in ev["reads"]}
    std = reads["standard"]
    off = reads["offset"]
    cov = reads["covered"]
    check(f"{step}: standard reads col0 RGBA from delivered PNG", std["rgba"] == list(pixels[0]),
          f"page={std['rgba']} png={list(pixels[0])}")
    check(f"{step}: standard composite matches independent Pillow/rule calc", std["rgb"] == exp_comp[0],
          f"page={std['rgb']} expected={exp_comp[0]}")
    check(f"{step}: standard control identical and match flag", std["control"] == exp_comp[0] and std["match"] is True,
          f"control={std['control']} match={std['match']}")
    check(f"{step}: offset really captures column 1", off["column"] == 1 and off["rgba"] == list(pixels[1])
          and off["rgb"] == exp_comp[1], f"col={off['column']} rgb={off['rgb']} expected={exp_comp[1]}")
    check(f"{step}: covered window has no data", cov["missing"] is True and cov["rgba"] is None, str(cov))

    canvas = rec.get("canvasPixels", {})
    centers = [c[:3] for c in canvas.get("screenBlockCentres", [])]
    check(f"{step}: on-screen canvas block centres equal exact composites", centers == exp_comp,
          f"canvas={centers} expected={exp_comp}")
    thumb = canvas.get("thumbBacking", [])
    # Reading a straight-alpha canvas back through Chrome's premultiplied 8-bit
    # backing can shift RGB by +/-1; alpha is exact. The authoritative map bytes
    # are the downloaded PNGs checked above.
    alpha_ok = [tuple(p)[3] for p in thumb] == [p[3] for p in pixels]
    rgb_close = all(abs(thumb[j][k] - pixels[j][k]) <= 1 for j in range(4) for k in range(3))
    check(f"{step}: thumbnail canvas backing preserves alpha and RGB within premult rounding",
          alpha_ok and rgb_close, f"thumb={thumb} png={[tuple(p) for p in pixels]}")

# 3. Adoption transitions and infeasible ticket.
steps_by = {s["step"]: s["snapshot"] for s in evidence["steps"]}
check("baseline adopts minus1", steps_by["ticket-baseline"]["adoptedKey"] == "minus1")
check("N<=3 ticket swaps to zero with change record",
      steps_by["ticket-n3"]["adoptedKey"] == "zero"
      and steps_by["ticket-n3"]["lastChange"] == {"from": "minus1", "to": "zero"})
check("D=0 ticket swaps back to minus1 with change record",
      steps_by["ticket-d0"]["adoptedKey"] == "minus1"
      and steps_by["ticket-d0"]["lastChange"] == {"from": "zero", "to": "minus1"})
both = steps_by["ticket-both-infeasible"]
check("both-tight ticket has no adoption/decision", both["adoptedKey"] is None and both["decision"] is None)
check("both-tight UI message says cannot export", "不能导出" in evidence["bothAdoptionText"], evidence["bothAdoptionText"][:120])
check("no browser console/page errors", not evidence["consoleErrors"] and not evidence["pageErrors"],
      f"console={evidence['consoleErrors'][:3]} page={evidence['pageErrors'][:3]}")
dl_names = {d["suggested"] for d in evidence["downloads"]}
check("browser downloads include both extreme ticket filenames",
      "glass-sort-stage-zero-4x1-N3-D223.png" in dl_names
      and "glass-sort-stage-minus1-4x1-N4-D0.png" in dl_names, str(sorted(dl_names)))
mon = (EVID / "old-monitor-smoke.txt").read_text(encoding="utf-8")
check("old Verified monitor still accepts via old alpha path", "Accepted · alpha" in mon and "156, 75, 103, 223" in mon)
check("old Covered monitor still goes Pending with missing second window", "Pending" in mon and "covered" in mon)

failed = [r for r in results if not r[1]]
report = ["# Glass Sort stage texture — independent verification", "",
          f"Checks: {len(results)} · passed: {len(results)-len(failed)} · failed: {len(failed)}", ""]
for name, ok, detail in results:
    report.append(f"- {'✅ PASS' if ok else '❌ FAIL'} **{name}**" + (f" — `{detail}`" if detail and not ok else (f" — {detail}" if detail else "")))
(EVID / "VERIFICATION-REPORT.md").write_text("\n".join(report) + "\n", encoding="utf-8")
print(f"\n{len(results)-len(failed)}/{len(results)} checks passed")
sys.exit(1 if failed else 0)
