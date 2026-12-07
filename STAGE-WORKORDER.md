# Glass Sort · 4×1 透明边舞台贴图工单（Stage texture work order）

本文件记录 `gsb_solo_574_5` 上新增的“画板裁条 → 覆盖采样 → 4×1 PNG → 背景合成窗读”工序。
旧功能（整屏单序 `Draw order`、全相机参考 `Draw full reference`、8×3 画板 PNG `Export board PNG`、
原 `Display receipt` 监看）全部保留，原有 36 个测试不变且全部通过；新增逻辑另有 14 个测试。

## 1. 取片：直接取真正的画板

页面打开后保持 `Pane set = Crossing`，点 **Mount panes**（装 Crossing），再点 **Draw full reference**。
此时 `state.rendered` 是真实画板（`GS-XXXXXXXX/1-full`，即 `reference(Crossing)`），舞台工序只读取它，
不重算场景、不修改原画。裁片为画板 **y=1 行、x=0…5 六个像素**；每个像素占半开单位格
`[x, x+1) × [1, 2)`，裁片矩形即 `[0,6) × [1,2)`。裁片以外一律按完全透明处理
（即使同一 8×3 画板在 x≥6 或其它行仍有玻璃）。

六个源像素（与 `test/glass.test.mjs` 的既有锚点一致，均为 8 位 straight RGBA，alpha=223）：

| 源 x | 远→近次序（x,1） | RGBA |
|---:|---|---|
| 0 | Teal → Violet → Amber | `(156, 75, 103, 223)` |
| 1 | Teal → Violet → Amber | `(156, 75, 103, 223)` |
| 2 | Teal → Violet → Amber | `(156, 75, 103, 223)` |
| 3 | Teal → Amber → Violet | `(102, 88, 162, 223)` |
| 4 | Amber → Teal → Violet | `(72, 117, 173, 223)` |
| 5 | Amber → Violet → Teal | `(67, 162, 136, 223)` |

## 2. 采样：四个宽两原格的方框，按实际覆盖面积计贡献

四个输出纹素由四个等宽方框采样，框宽 2 个原格、高 1 个原格（对齐 y=1 行），左起边只能落在
原世界列 **L = −1** 或 **L = 0**。方框与源像素格的交面积 `a`（整数网格下即交宽）作为权重。

RGB 在本工序按**线性 8 位值**直接运算；内部保留精确分数，**只在写 8 位 PNG 像素时舍入**
（沿用 `src/blend.mjs` 的 `Math.round`，正数 .5 向上）。为保证半透明颜色正确、且边界框中
“裁片外的透明半格”不把实色染黑，按预乘形式做面积滤波再反预乘：

```
W  = Σ a·A_source
PR = Σ a·R_source·A_source   （PG、PB 同理）
A_out_exact = W / 框面积(=2)
R_out_exact = PR / W         （alpha 加权的直线色；W=0 时整格 RGBA=(0,0,0,0)）
写盘字节 = round(R_out_exact), …, round(A_out_exact)
```

### 稿 B：左起 L = −1（对称淡出稿，`minus1`）

框区间 `[-1,1) [1,3) [3,5) [5,7)`；覆盖依次为 `{x0:1}`、`{x1,x2 各1}`、`{x3,x4 各1}`、`{x5:1}`
（两端框各有一半落在裁片外）。

| T | 框区间 | 写盘 RGBA | 写盘前精确值 |
|---:|---|---|---|
| 0 | `[-1,1)` | `(156, 75, 103, 112)` | `(156, 75, 103, 111.5)` |
| 1 | `[1,3)` | `(156, 75, 103, 223)` | `(156, 75, 103, 223)` |
| 2 | `[3,5)` | `(87, 103, 168, 223)` | `(87, 102.5, 167.5, 223)` |
| 3 | `[5,7)` | `(67, 162, 136, 112)` | `(67, 162, 136, 111.5)` |

指标：**N = 4**（四个纹素 alpha 均非零），**D = |αT0−αT3| = |112−112| = 0**（两端对称淡出）。
首格验证点：透明的裁片外半格权重为 alpha 0，反预乘后 T0 的 RGB 仍是 `(156,75,103)`，
alpha 为 `223/2=111.5 → 112`，没有被平均成 `(78,37,51,…)` 的黑染色。

### 稿 A：左起 L = 0（省纹素紧凑稿，`zero`）

框区间 `[0,2) [2,4) [4,6) [6,8)`；覆盖依次为 `{x0,x1}`、`{x2,x3}`、`{x4,x5}`、**无覆盖**。

| T | 框区间 | 写盘 RGBA | 写盘前精确值 |
|---:|---|---|---|
| 0 | `[0,2)` | `(156, 75, 103, 223)` | `(156, 75, 103, 223)` |
| 1 | `[2,4)` | `(129, 82, 133, 223)` | `(129, 81.5, 132.5, 223)` |
| 2 | `[4,6)` | `(70, 140, 155, 223)` | `(69.5, 139.5, 154.5, 223)` |
| 3 | `[6,8)` | `(0, 0, 0, 0)` | 完全无覆盖，全零 |

指标：**N = 3**（仅 T0…T2 非零），**D = |223−0| = 223**（左外端满 alpha、右外端全透明的硬不对称，
正好顶在基线容许差 223 上）。导出图严格含 4 个像素。

## 3. 工单限制、系统采用与取舍

限制量：`N` = 非零 alpha 纹素数；`D` = 左右最外纹素 alpha 差。页面提供数值输入与四张工单按钮，
采用策略 `selectAdoption`（`src/stage.mjs`）：限制为硬约束；合规稿之间按
**D 升序（两端淡出对称优先）→ N 降序（多占有效纹素）→ 左起列升序** 确定性选择，并在页面写明策略。

| 工单 | 限制 | 合规稿 | 系统实际采用 | 换图确认 |
|---|---|---|---|---|
| 基线 baseline | N≤4, D≤223 | 稿 B、稿 A 均合规 | **稿 B（L=−1）** | — |
| 极限工单 A（收紧纹素） | N≤3, D≤223 | 仅稿 A | **稿 A（L=0）** | 采用记录 `minus1 → zero`，PNG 哈希与像素全部更换 |
| 极限工单 B（收紧端差） | N≤4, D=0 | 仅稿 B | **稿 B（L=−1）** | 采用记录 `zero → minus1`，PNG 换回对称稿 |
| 两限同时收紧 | N≤3 且 D=0 | **无** | 不采用 | 导出按钮禁用，页面明示“当前单不能导出” |

**取舍说明**：稿 A 把裁条压进播放机 3 个有效纹素（第 4 个两格方框落在裁片外 `[6,8)`，
T3 全零），少占一个有效纹素，但两端 alpha 为 223 对 0、D=223，舞台边缘是硬切且不对称；
稿 B 用满 4 个有效纹素，换取两端各半覆盖的匹配淡出（α=112 对 112，D=0），
透明边与“带透明边的小尺寸舞台贴图”目标一致。基线两限都宽松时，本系统按对称优先采用稿 B；
一旦工单把有效纹素上限收到 3，系统必须真正换用稿 A；把端差收到 0，则必须真正换回稿 B；
两限同时收紧在几何上无解，当前单不能导出（不扫描其它裁片、不加滤镜、不做自动尺度）。

## 4. 演出屏实读：PNG 8 位 RGBA 压在可切换背景上

两个现场可切换背景：`(20,40,80)` 深蓝、`(240,80,20)` 橙红。合成按已交 PNG 的 8 位 RGBA 做
source-over（线性 8 位值，结果按同一舍入写读值；合成通道不可能出现 .5 平局）：

```
out_c = round((R·A + Bg_c·(255−A)) / 255)
```

窗映射（新舞台监看，**不沿用旧画板的 alpha===223 检查**）：

- **标准窗 Standard（标准窗）**：抓输出 **列 0**；其合成 RGB 与“约定的列 0 同背景对照色”逐通道比对，
  一致显示 `MATCH`，不一致判 `Rejected · retreat`；
- **偏窗 Offset（偏窗）**：实际抓输出 **列 1**，作为见证读值；
- **遮窗 Covered（遮窗）**：拿不到数据，`missing`，结论保持 `Pending · no data`。
- 换稿或换背景都会使旧证据失效，必须重新 **Read stage windows** 生成新证据（证据带序号、PNG FNV 指纹、背景与读值）。

独立复算的关键实读值（Pillow 解码下载的 PNG 后重算，50 项检查全部通过）：

| 工单/稿 | 背景 | 标准窗 col0 RGB | 偏窗 col1 RGB |
|---|---|---|---|
| A · N≤3 · L=0 | `(20,40,80)` | `(139, 71, 100)` | `(115, 77, 126)` |
| A · N≤3 · L=0 | `(240,80,20)` | `(167, 76, 93)` | `(143, 82, 119)` |
| B · D=0 · L=−1 | `(20,40,80)` | `(80, 55, 90)` | `(139, 71, 100)` |
| B · D=0 · L=−1 | `(240,80,20)` | `(203, 78, 56)` | `(167, 76, 93)` |

例如稿 B 首格 `(156,75,103,112)` 压在橙底上得 `(203,78,56)`：是半覆盖玻璃与橙底的正确混合，
而非把实色染黑后的结果。页面 `#stage-screen` 把这些精确合成值写成不透明 4×1 缓冲再最近邻放大到
320×80，驱动脚本在放大画布的每个纹素块中心读回像素，与上表完全一致。

## 5. 产物与证据

- `exports/extreme-ticket-N3-left0.png` —— 极限工单 A（N≤3）从原首页实际导出的 4×1 PNG（稿 A）。
- `exports/extreme-ticket-D0-left-1.png` —— 极限工单 B（D=0）从原首页实际导出的 4×1 PNG（稿 B）。
- `exports/baseline-adopted-minus1-4x1.png` —— 基线工单系统采用稿 B 的导出。
- `exports/board-glass-sort-8x3.png` —— 旧 **Export board PNG** 路径仍导出真实 8×3 画板（未受影响）。
- `evidence/stage-evidence.json` —— Playwright 驱动完整会话的结构化证据（每步快照、采用换图记录、
  四次“稿×背景”窗读、画布块中心读回、下载清单、控制台/页面错误为空、旧监看冒烟文本）。
- `evidence/VERIFICATION-REPORT.md` —— `verify/check_exports.py` 的 50 项独立核对结果（全部 PASS）。
- `evidence/stage-n3-{blue,orange}.png`、`evidence/stage-d0-{blue,orange}.png` —— 四种状态下
  整个 Stage 区块的真实浏览器截图（含真实缩图、逐格 RGBA、覆盖图、窗读与判定）。
- `evidence/shot-both-infeasible.png` —— 两限同时收紧、不可导出的状态。
- `evidence/old-monitor-smoke.txt` —— 旧 Display receipt（Verified 两窗 Accepted·alpha；
  Covered 第二窗 missing → Pending）仍正常。
- `verify/drive_stage.py` —— 原生 Chromium + Playwright 驱动：起页 → Mount Crossing → Draw full reference
  → 四张工单 → 两个极限 PNG 下载 → 两背景 × 读窗 → 旧功能冒烟。
- `verify/check_exports.py` —— 用 Pillow 独立解码下载 PNG、重算采样与合成并比对页面证据/画布读回。
- `verify/probe_canvas.py` —— 早期确认 Chromium canvas 直读 straight alpha 会经预乘 8 位回环产生 ±1，
  因此实读以已交 PNG 的 8 位 RGBA + 规定合成公式为准（下载文件字节由 Pillow 精确核验）。

## 6. 复现

```bash
# 终端 1：在 /workspace 启动规定的静态服务
python3 -m http.server 8000
# 原生浏览器打开 http://localhost:8000 ：
#   Mount panes(Crossing) → Draw full reference
#   → 点 Baseline / Extreme A N≤3 / Extreme B D=0 / Both tightened
#   → Adopt compliant draft → Export adopted 4×1 PNG
#   → 切换 (20,40,80)/(240,80,20) → Read stage windows

# 自动化证据（本容器已具备 /opt/pointwise-env 的 Playwright + Chromium）
PLAYWRIGHT_BROWSERS_PATH=/opt/pointwise-env/browsers python3 -I verify/drive_stage.py
PLAYWRIGHT_BROWSERS_PATH=/opt/pointwise-env/browsers python3 -I verify/check_exports.py

# 测试
node --test --test-reporter=tap test/glass.test.mjs
node --test --test-reporter=tap test/stage.test.mjs
```

本容器原先没有 CJK 字体，截图里中文会呈豆腐块；已把文泉驿正黑装入 `~/.local/share/fonts`
（`fc-cache` 已刷新），新启动的 Chromium 可正常显示中文。DOM 文本、PNG 字节与数值核对不依赖字体。

## 7. 改动文件

- 新增 `src/stage.mjs`（纯逻辑：裁片、覆盖面积采样、指标、工单采用、背景合成、窗映射、指纹）。
- 新增 `test/stage.test.mjs`（14 个测试，锁定全部关键数值与无解情形）。
- `src/archive.mjs`：抽出通用 `encodeRGBAPNG(raster,w,h)`；原 `encodePNG` 仍编码 8×3 画板，API 不变。
- `index.html`：在 Composition 与 Display receipt 之间新增 `#stage` 区块（缩图/演出屏、背景切换、
  限制输入与四张工单、两张稿卡片容器、三窗读列表与判定）；旧节点与脚本引用全部保留。
- `style.css`：新增舞台工序样式与 CJK 字体回退栈；旧样式规则不变。
- `src/app.mjs`：接入舞台状态与渲染/事件/下载/读窗，暴露 `window.GlassSortStage` 供自动核验；
  旧 app 流程（mount/print/full/connect/capture/save/open/png/ticket）逐行保留。
