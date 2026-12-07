# Glass Sort — Amber 增强采用交付包

本目录是 `gsb_solo_574_2` 工单的实际产物。所有 PNG 都由项目自身的
`src/archive.mjs` 编码器生成（8×3、8-bit RGBA、直通色），所有 JSON 都可被
`src/archive.mjs` / `src/station.mjs` 或浏览器显示台重新核对。

## 结论数字（全部经脚本与真实浏览器双重核对）

- 旧参考（三片均 1/2，Crossing 全深度渲染）：
  - `(1,1)` = `[156,75,103,223]`，远→近 `Teal → Violet → Amber`
  - `(6,1)` = `[67,162,136,223]`，远→近 `Amber → Violet → Teal`
- 第一笔试验（仅 Amber 3/4，其余 1/2）：
  - `(1,1)` = `[201,52,65,239]`，Amber 实贡献系数 **3/4**
  - `(6,1)` = `[78,153,129,239]`，Amber 实贡献系数 **3/16**
  - 全图最大直通 RGB 差 = **45**，alpha 字节恒为 239
- 默认工单（见证 (1,1)/(6,1)，最小可见 3/16，alpha 224–245，ΔRGB≤60）的两个非支配件：
  - **(Δ45, 最小可见 3/16)** = `Amber 3/4, Teal 1/2, Violet 1/2`（即第一笔试验件）
  - **(Δ54, 最小可见 9/32)** = `Amber 3/4, Teal 1/4, Violet 1/2`
- 严格工单（最小可见 9/32，ΔRGB≤54）唯一出件即上述第二件：
  - `(1,1)` = `[207,46,63,231]`（Amber 系数 3/4）
  - `(6,1)` = `[104,108,140,231]`（Amber 系数 9/32）
  - alpha 字节全图恒为 **231**；全图最大 RGB 差 **54**
  - ΔRGB 上限收紧到 **53 → 0 个可行设置**，按规则保留上一张成件
- 独立显示台（用收到的透明文件字节本身，按 `round(RGBA×alpha/255 + 底色×(1−alpha/255))`）：
  - 红底 `[255,0,0]`：两见证偏差 **44, 44 → Accepted（≤45）**
  - 黑底 `[0,0,0]`：两见证偏差 **52, 44 → Rejected**（第一点 52>45）

## 目录

- `reference/glass-sort-reference-crossing-all-half.png` — 旧参考真实 PNG（三片各 1/2）
- `reference/reference-rgba8.json` — 旧参考 24 像素 RGBA8 数组
- `experiment/glass-sort-amber-trial-a34.png` — 第一笔新动作（Amber 3/4）真实 PNG
- `adopted/glass-sort-adopted-crossing-9-32.png` — **最终采用的真实 8×3 透明 PNG（严格 9/32 件）**
- `adopted/glass-sort-work-order-crossing.json` — **小工单**：原场景、实际不透明度、两见证、硬限、采用身份与 Pareto 枚举
- `adopted/glass-sort-work-order-default-3-16.json` — 默认 60/3/16 工单记录（自动采用 Δ45 件）
- `adopted/alternative-maxdiff45-vis3-16.png` — 相对最终采用件的另一幅真实候选图（Δ45/3/16）
- `archive/glass-sort-board-baseline.json` — 旧全参考画板的可重放档案（pack/reopen 校验）
- `archive/glass-sort-adopted-board.json` — 严格采用件的可重放画板档案（含 enhancement 命令与工单）
- `archive/display-receipt-verified.json` — 旧显示台 Verified 两次读窗收件（Accepted · alpha）
- `archive/display-receipt-offset.json` — Offset 站点收件
- `archive/display-receipt-covered-pending.json` — Covered 遮罩站第二读点缺失、结论 Pending
- `station/red-station-receipt.json` / `black-station-receipt.json` — Node 独立台从磁盘 PNG+工单算出的正式收件
- `station/ledger-continuation.json` — “保存第一点→重开→续读第二点”与换台/换件隔离的账本模拟
- `screenshots/` — 真实 Chromium 中的书桌增强面板与红/黑显示台截图
- `browser-downloads/` — 用 Playwright 驱动真实页面点击下载的 PNG/工单/收件与 `e2e-summary.json`（39/39 检查通过）；
  其中浏览器下载的三张 PNG 与本目录规范文件 **SHA-256 完全一致**
- `MANIFEST.json` — 全部生成文件的 sha256、字节数与关键指标

## 复现

```bash
# 重新生成全部产物并断言所有关键数字
node tools/build-artifacts.mjs

# 全部回归测试（62 个：原 36 + 新增 26）
node --test --test-reporter=tap

# 起页面后用浏览器打开 /index.html 与 /station.html
python3 -m http.server 8000
```

真实浏览器端到端（使用容器内 Playwright + chrome-headless-shell）：

```bash
LD_LIBRARY_PATH=/opt/pointwise-env/libs/usr/lib/x86_64-linux-gnu:/opt/pointwise-env/libs/lib/x86_64-linux-gnu \
PYTHONPATH=/opt/pointwise-env/site-packages python3 tools/e2e_check.py
```
