# 汇报工作台 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 WebDeck 里加一个"汇报"模块：员工在左边和 AI 对话、上传 Word/Excel/PDF，右边实时一页页出现演讲型汇报网页；数字可追溯到来源、可在数据表里改；汇报带部门和时间段，并有一套参照钉钉文档的权限。

**Architecture:** 汇报复用 `decks` 表（`kind = "report"`）。正文仍是 WebDeck Markdown，数字和图表以 `{{v:key}}` / `{{chart:key}}` 引用独立存储的结构化数据，由 `@webdeck/deck` 的 `buildDeck` 在浏览器和服务器两端渲染。AI 走一个流式接口，服务器解析流、核对来源、合并数字（手动修改受保护），每轮存一个带数据快照的版本。

**Tech Stack:** Next.js 16 (App Router)、Drizzle + Postgres、Auth.js、`@anthropic-ai/sdk`、`xlsx`、`unpdf`、Node 内置测试 `node:test` + `tsx`、`playwright-core`。

**Spec:** `docs/superpowers/specs/2026-11-20-report-studio-design.md`（执行者先读它，再读本计划）

## Global Constraints

- 分支 `feat/report-studio`，从 `feat/theme-library` 切出（依赖主题注册表和 `themeDesign`）。
- 不新增运行时依赖。图表在构建时生成内联 SVG，不引入图表库。
- 输出仍是单文件 HTML，不依赖外部脚本。
- `WEBDECK_AI_MOCK=1` 下全流程可跑，模拟输出至少含一张图表和一个 `[[待补充：…]]`。
- 文案规则复用 `apps/web/lib/ai/style-rules.ts` 的 `COPY_RULES`；生成结果用 `findStyleProblems` 检查。
- 外贸方案（`kind = "proposal"`）行为不变：`/decks` 只列 proposal，旧权限规则（创建人和管理员）不变，`npm run verify:themes` 仍全过。
- 密钥规则见 `~/.claude/CLAUDE.md`：不读 `.env*`、不打印密钥。测试账号 `test@gmail.com` / `test1234` 只出现在仅本地生效的脚本或文件里，不进入会发布到生产的代码。
- 可单测的逻辑放在不依赖 `@/lib/db` 的纯模块里，用相对路径 import，测试文件与模块同目录，命名 `*.test.ts`。
- **汇报界面只用黑白两色（用户补充要求）。** `/reports` 下的全部页面、`report-studio.tsx`、`share-dialog.tsx`、部门设置页：颜色只能是 `#000`、`#fff`（Tailwind 用 `black`/`white`，或 `ink`/`card` 当且仅当它们就是这两个值），不用灰色、强调色、阴影、渐变、圆角大于 4px。层次靠字重、字号、留白、1px 黑线、黑底反白；禁用状态用虚线边框。预览 iframe 里的汇报网页不受此限。界面元素能少则少。
- 每个任务结束跑 `npm test`、`npm run typecheck -w web`、`npm run lint -w web`（不新增警告）。

## Review Focus

1. **模型引用了不存在的 key**（`{{v:xyz}}` 或 `{{chart:xyz}}`）：页面渲染成"缺少数据"的待补充标签，不崩、不留原始花括号。测试在 Task 2。
2. **流在中途断开或模型报错**：已显示的页面不写库，上一版本保持不变，对话里显示错误，用户可重试。测试在 Task 8（解析器对截断流的行为）和 Task 13（端到端）。
3. **Excel 里的百分比、日期、公式单元格**：保存单元格的计算结果 `v` 和显示文字 `w`；`0.18` 带 `%` 格式的单元格显示为 `18%`；校验用 `v`。测试在 Task 5。
4. **员工在数据表改数字的同时 AI 正在生成**：AI 这一轮结束合并时，手动修改依然胜出。测试在 Task 6。
5. **跨年周**：`2026-12-31` 属于 `2026-W53`，`2027-01-01` 也属于 `2026-W53`。测试在 Task 4。

---

## File Structure

```
packages/deck/src/
  data.ts            DeckValue / DeckChart / DeckData 类型，formatValue，computeDerived
  chart.ts           renderChart(chart, values, opts) → SVG 字符串
  markdown.ts        (改) buildDeck 增加 data / embedData，解析 {{v:}} {{chart:}}
  data.test.ts, chart.test.ts, markdown.test.ts
themes/*/theme.css   (改) --wd-chart-1..4
runtime/webdeck.css  (改) .wd-chart 基础样式
scripts/lint-themes.mjs, scripts/build-deck.ts, scripts/verify-themes.mjs  (改)
examples/fixtures/report-zh.md + report-zh.data.json  (新)

apps/web/lib/
  db/schema.ts                 (改) 新表和新列
  drizzle/0003_*.sql           (生成)
  reports/period.ts            periodFor(cadence, date)
  reports/permissions-core.ts  resolveLevel(facts) 纯函数，Level，can()
  reports/permissions.ts       levelFor(userId, deck) 读库后调用 resolveLevel
  reports/sources.ts           validateValues(values, files) 纯函数
  reports/merge.ts             mergeValues(current, incoming, ctx) 纯函数
  reports/stream.ts            ReportStreamParser 纯类
  reports/store.ts             读写 deck_values / deck_charts / deck_messages，saveTurn()
  extract/text.ts              (改) sheetPages 同时产出 sheets
  ai/report.ts                 REPORT_SYSTEM，streamReport()，mock
  publish.ts                   (改) 版本快照 data，发布比较 data，嵌入机器可读数据
app/api/reports/[id]/chat/route.ts    流式对话接口
app/api/reports/[id]/files/route.ts   对话附件上传
app/(admin)/reports/page.tsx, new/page.tsx, [id]/page.tsx, actions.ts
components/report-studio.tsx   左右分栏客户端组件（对话、预览、缩略图、数据表）
components/deck-preview.tsx    从 DeckEditor 抽出的预览 iframe
app/(admin)/settings/departments/…   部门、成员、空间设置
components/share-dialog.tsx    协作者与可见范围
scripts/e2e-report.mjs         端到端脚本（本地）
```

---

### Task 1: 分支、测试运行器、数据类型和派生计算

**Files:**
- Modify: `package.json`（root）
- Create: `packages/deck/src/data.ts`, `packages/deck/src/data.test.ts`
- Modify: `packages/deck/src/index.ts`

**Interfaces:**
- Produces:
  ```ts
  type ValueSource =
    | { kind: "cell"; fileId: string; sheet: string; cell: string }
    | { kind: "quote"; fileId: string; page: number; quote: string }
    | { kind: "derived"; op: DerivedOp; of: string[] };
  type DerivedOp = "sum" | "diff" | "pct_change" | "ratio" | "avg";
  type DeckValue = { key: string; label: string; value: number | string; unit?: string; display?: string;
                     source: ValueSource | null; edited: { by: string; at: string; original: number | string } | null };
  type DeckChart = { key: string; type: "bar" | "line" | "table"; title?: string; categories: string[];
                     series: { name: string; valueKeys: string[] }[] };
  type DeckData = { values: Record<string, DeckValue>; charts: Record<string, DeckChart> };
  formatValue(v: DeckValue): string
  computeDerived(values: Record<string, DeckValue>): Record<string, DeckValue>
  ```

- [ ] **Step 1: 加测试脚本**（分支 `feat/report-studio` 已存在，设计文档和本计划已提交）

root `package.json` 加 `"test": "node --import tsx --test \"packages/**/*.test.ts\" \"apps/web/lib/**/*.test.ts\""`。

- [ ] **Step 2: 写失败的测试 `data.test.ts`**

```ts
test("pct_change computes from referenced values", () => {
  const out = computeDerived({
    a: val("a", 118), b: val("b", 100),
    g: { ...val("g", 0), unit: "%", source: { kind: "derived", op: "pct_change", of: ["a", "b"] } },
  });
  assert.equal(out.g.value, 18);
});
test("sum / diff / ratio / avg", () => { /* sum [1,2,3]=6, diff [5,2]=3, ratio [1,4]=0.25, avg [2,4]=3 */ });
test("derived of a derived resolves in dependency order", () => { /* c = sum(a,b); d = diff(c,a) */ });
test("missing or non-numeric input yields value '' and leaves others intact", () => {});
test("cycle does not hang: both keys become ''", () => {});
test("formatValue uses display when present, else value + unit", () => {
  assert.equal(formatValue({ ...val("x", 18), unit: "%" }), "18%");
  assert.equal(formatValue({ ...val("x", 0.18), display: "18%" }), "18%");
  assert.equal(formatValue({ ...val("x", 1234567), unit: "万元" }), "1,234,567万元");
});
```
`val(key, value)` 是测试里的小工厂，`source: null, edited: null`。

- [ ] **Step 3: 跑测试确认失败**

Run: `npm test` → FAIL，`computeDerived` 未定义。

- [ ] **Step 4: 在 `data.ts` 实现上面的类型和两个函数，`index.ts` 导出**

`pct_change` 结果保留一位小数；`ratio` 保留四位；数字格式用 `toLocaleString("en-US")`。

- [ ] **Step 5: 跑测试确认通过；commit**

```bash
git add package.json packages/deck/src/data.ts packages/deck/src/data.test.ts packages/deck/src/index.ts
git commit -m "feat(deck): report data types and derived values"
```

---

### Task 2: buildDeck 渲染数字引用、SVG 图表和内嵌数据

**Files:**
- Create: `packages/deck/src/chart.ts`, `packages/deck/src/chart.test.ts`, `packages/deck/src/markdown.test.ts`
- Modify: `packages/deck/src/markdown.ts`（`BuildOptions`、`renderSlide` 的替换链第 69-70 行附近、`renderDocument`）

**Interfaces:**
- Consumes: Task 1 的 `DeckData`、`formatValue`
- Produces:
  ```ts
  BuildOptions.data?: DeckData
  BuildOptions.embedData?: Record<string, unknown>   // 写入 <script type="application/json" id="webdeck-data">
  renderChart(chart: DeckChart, values: Record<string, DeckValue>): string   // 返回 <figure class="wd-chart">…</figure>
  ```
  `{{v:key}}` → `<span class="wd-v" data-key="key">18%</span>`
  缺 key → `<span class="wd-todo">缺少数据：key</span>`（与现有 `.wd-todo` 同样式）
  独占一行的 `{{chart:key}}` → `renderChart(...)`，缺 key 同上

- [ ] **Step 1: 写失败的测试**

```ts
// markdown.test.ts
test("value reference renders formatted value", () => {
  const { html } = buildDeck("# 增长 {{v:g}}", { data: data({ g: { value: 18, unit: "%" } }) });
  assert.match(html, /<span class="wd-v" data-key="g">18%<\/span>/);
});
test("unknown value key renders a todo chip, no braces left", () => {
  const { html } = buildDeck("# {{v:nope}}", { data: data({}) });
  assert.match(html, /class="wd-todo"[^>]*>缺少数据：nope/);
  assert.doesNotMatch(html, /\{\{v:/);
});
test("no data option leaves {{v:}} as todo too", () => {});
test("chart line becomes a figure with one rect per bar", () => { /* 2 series × 3 categories → 6 <rect class="wd-bar" */ });
test("value inside inline code is not replaced", () => { /* `{{v:g}}` 保持原样 */ });
test("embedData is JSON-escaped into head", () => {
  const { html } = buildDeck("# x", { embedData: { title: "</script><b>" } });
  assert.match(html, /<script type="application\/json" id="webdeck-data">/);
  assert.doesNotMatch(html, /<\/script><b>/);
});
// chart.test.ts
test("bar heights scale to the max value", () => {});
test("line chart emits one <polyline> per series", () => {});
test("table type renders <table> with formatted values", () => {});
test("source caption lists distinct source files via .wd-src", () => {});
test("svg uses var(--wd-chart-N) for series colours and has viewBox, no fixed width", () => {});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm test` → FAIL。

- [ ] **Step 3: 实现**

SVG 用 `viewBox="0 0 640 300"`、`width="100%"`，系列颜色 `var(--wd-chart-1)` 到 `var(--wd-chart-4)` 循环，文字 `fill="currentColor"`。图下 `<figcaption>` 放标题和来源 `.wd-src`。`embedData` 里的 `<` 转义成 `\u003c`。替换必须在 marked 渲染之后、只作用于非 `<code>`/`<pre>` 内的文本（沿用现有 todo/src 的做法并加测试）。

- [ ] **Step 4: 跑测试确认通过；`npm run typecheck -w web`；commit**

```bash
git commit -am "feat(deck): value references, svg charts and embedded data"
```

---

### Task 3: 主题图表颜色、样稿和渲染校验

**Files:**
- Modify: `themes/*/theme.css`（6 个），`runtime/webdeck.css`，`scripts/lint-themes.mjs`，`scripts/build-deck.ts`，`themes/README.md` 第五节
- Create: `examples/fixtures/report-zh.md`，`examples/fixtures/report-zh.data.json`

**Interfaces:**
- Consumes: Task 2 的 `BuildOptions.data`
- Produces: 每个主题定义 `--wd-chart-1..4`；`build-deck.ts` 若存在同名 `.data.json` 则作为 `data` 传入

- [ ] **Step 1: lint 加规则并确认现有主题失败**

`lint-themes.mjs`：每个 `theme.css` 必须定义 `--wd-chart-1`、`--wd-chart-2`、`--wd-chart-3`、`--wd-chart-4`。
Run: `npm run lint:themes` → FAIL（6 个主题都缺）。

- [ ] **Step 2: 各主题加颜色，`runtime/webdeck.css` 加 `.wd-chart` 基础样式**

颜色取自各主题 `design.md` 已有色板，不引入新色相；`.wd-chart svg { max-width:100%; height:auto }`，手机下 `figure` 宽度 100%。
Run: `npm run lint:themes` → PASS。

- [ ] **Step 3: 写样稿**

`report-zh.md`：8 页中文季度汇报，演讲型密度，含 `{{v:}}`、一张 bar、一张 line、一个 `[[待补充：…]]`。`report-zh.data.json` 是对应的 `DeckData`。`build-deck.ts` 读同名 `.data.json`。

- [ ] **Step 4: 渲染校验**

Run: `CHROMIUM_PATH=~/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome npm run verify:themes`
Expected: `✓ 6 themes × 4 decks: no overflow`。人工查看 6 张 `*--report-zh--desktop.png` 和 `--phone.png`：图表颜色属于主题、手机不横向滚动。

- [ ] **Step 5: commit**

```bash
git commit -am "feat(themes): chart colours and a report fixture"
```

---

### Task 4: 数据库结构、迁移和时间段

**Files:**
- Modify: `apps/web/lib/db/schema.ts`
- Create: `apps/web/drizzle/0003_*.sql`（由 drizzle-kit 生成），`apps/web/lib/reports/period.ts`，`apps/web/lib/reports/period.test.ts`

**Interfaces:**
- Produces（表名和列名按此，类型以 Task 1 为准）：
  ```
  decks + kind text "proposal"|"report" default "proposal" not null
        + department_id text null → departments.id
        + period text null
        + submitted_at timestamp null
        + visibility text "inherit"|"private"|"org" default "inherit" not null
  departments: id, org_id, name, cadence "weekly"|"monthly"|"quarterly", sort_order int, archived_at
  department_members: department_id, user_id, role "lead"|"member"   PK(department_id,user_id)
  space_settings: department_id PK, default_member_level Level default "view",
                  allow_external_share bool default true, allow_download bool default true, watermark bool default false
  deck_permissions: id, deck_id, principal_kind "user"|"department"|"role", principal_id, level Level
  deck_sources: deck_id, file_id, added_at   PK(deck_id,file_id)
  deck_values: deck_id, key, data jsonb DeckValue   PK(deck_id,key)
  deck_charts: deck_id, key, data jsonb DeckChart   PK(deck_id,key)
  deck_messages: id, deck_id, user_id, role "user"|"assistant", content text, attachments jsonb string[],
                 slide_index int null, created_at
  knowledge_files + purpose "knowledge"|"report" default "knowledge" not null, + sheets jsonb null
  deck_versions + data jsonb null   (DeckData 快照)
  OrgSettings + docDefaults?: { externalShare: boolean; addCollaborators: "edit"|"manage";
                                 internalOnly: boolean; download: "download"|"edit"; watermark: boolean }
  type Level = "manage" | "edit" | "download" | "view"
  type DocDefaults = NonNullable<OrgSettings["docDefaults"]>
  type SpaceSettings = { defaultMemberLevel: Level; allowExternalShare: boolean; allowDownload: boolean; watermark: boolean }
  // 这三个类型从 apps/web/lib/reports/permissions-core.ts 导出，schema.ts 引用它们
  periodFor(cadence: "weekly"|"monthly"|"quarterly", date: Date): string
  ```

- [ ] **Step 1: 写 `period.test.ts` 并确认失败**

```ts
test("weekly uses ISO week", () => {
  assert.equal(periodFor("weekly", new Date("2026-11-20")), "2026-W47");
  assert.equal(periodFor("weekly", new Date("2026-12-31")), "2026-W53");
  assert.equal(periodFor("weekly", new Date("2027-01-01")), "2026-W53");
});
test("monthly", () => assert.equal(periodFor("monthly", new Date("2026-11-20")), "2026-11"));
test("quarterly", () => assert.equal(periodFor("quarterly", new Date("2026-11-20")), "2026-Q4"));
```

- [ ] **Step 2: 实现 `periodFor`，测试通过**

- [ ] **Step 3: 改 schema，生成并应用迁移**

Run: `npm run db:generate` → 生成 `0003_*.sql`，检查只含新增表和列、无 DROP。
Run: `npm run db:migrate`（本地 `webdeck-dev-db`）→ 成功。
Run: `npm run typecheck -w web` → PASS。

- [ ] **Step 4: `/decks` 列表和 `createDeck` 限定 proposal**

`app/(admin)/decks/page.tsx` 查询加 `eq(decks.kind, "proposal")`；看板若统计方案数同样过滤。`/knowledge` 列表加 `eq(knowledgeFiles.purpose, "knowledge")`。

- [ ] **Step 5: commit**

```bash
git commit -am "feat(db): report tables, departments and permissions schema"
```

---

### Task 5: Excel 单元格和来源核对

**Files:**
- Modify: `apps/web/lib/extract/text.ts`（`sheetPages`，第 36-45 行）
- Create: `apps/web/lib/extract/sheets.ts`，`apps/web/lib/extract/sheets.test.ts`，`apps/web/lib/reports/sources.ts`，`apps/web/lib/reports/sources.test.ts`

**Interfaces:**
- Consumes: Task 1 `DeckValue`
- Produces:
  ```ts
  type SheetCells = { name: string; range: string; truncated: boolean;
                      cells: Record<string, { v: number | string | boolean; w?: string; t: "n" | "s" | "b" | "d" }> };
  readSheets(data: Uint8Array, csv?: boolean, maxCells = 50_000): SheetCells[]
  sheetsToPrompt(sheets: SheetCells[]): string            // 每行 "A5=9月 | B5=1234.5 | C5=18%"
  type SourceFile = { id: string; pages: { page: number; text: string }[]; sheets: SheetCells[] | null };
  validateValues(values: DeckValue[], files: SourceFile[]):
    { values: DeckValue[]; dropped: { key: string; reason: string }[]; corrected: { key: string; from: unknown; to: unknown }[] }
  ```

- [ ] **Step 1: 写失败的测试**

```ts
// sheets.test.ts — 用 XLSX.utils 在内存里构造工作簿
test("keeps raw value and formatted text for percent cells", () => { /* B2 v=0.18 z="0%" → { v:0.18, w:"18%", t:"n" } */ });
test("formula cell keeps computed result", () => {});
test("dates are kept as their formatted text", () => {});
test("truncates past maxCells and sets truncated", () => {});
// sources.test.ts
test("cell source: wrong value is corrected to the cell's v", () => {});
test("cell source: missing sheet or cell drops the value", () => {});
test("percent cell: model value 18 with unit % matches v 0.18", () => {});
test("quote source: quote must be in page text ignoring whitespace, value must be in quote", () => {});
test("quote not found drops the value with a reason", () => {});
test("derived and null sources pass through unchanged", () => {});
```

- [ ] **Step 2: 跑测试确认失败；实现；跑测试确认通过**

`sheetPages` 改为调用 `readSheets` 后用 `sheetsToPrompt` 生成文字，并让 `extractPages` 的调用方能拿到 `sheets`（返回值加可选字段，不改变现有调用方的行为）。百分比匹配规则：单元格有 `%` 格式时，`value` 等于 `v*100`（容差 0.05）也算一致。

- [ ] **Step 3: commit**

```bash
git commit -am "feat(reports): keep spreadsheet cells and verify value sources"
```

---

### Task 6: 数字合并（手动修改受保护）

**Files:**
- Create: `apps/web/lib/reports/merge.ts`，`apps/web/lib/reports/merge.test.ts`

**Interfaces:**
- Consumes: Task 1 `DeckValue`、`computeDerived`
- Produces:
  ```ts
  mergeValues(current: Record<string, DeckValue>, incoming: DeckValue[], opts: { scope: "deck" | "slide" }):
    { values: Record<string, DeckValue>; kept: string[]; sourceChanged: { key: string; edited: unknown; fileNow: unknown }[] }
  ```

- [ ] **Step 1: 写失败的测试**

```ts
test("new keys are added, unedited keys are replaced", () => {});
test("edited value survives an incoming value for the same key", () => {});
test("edited value survives when incoming omits the key, even in deck scope", () => {});
test("incoming that differs from an edited value's original reports sourceChanged", () => {
  // current.k: value 17.6, edited.original 18; incoming.k value 19 from file → sourceChanged [{key:"k", edited:17.6, fileNow:19}]
});
test("deck scope drops unedited keys not in incoming; slide scope keeps them", () => {});
test("derived values are recomputed after merge using edited inputs", () => {});
test("edit made during generation still wins (current read at merge time)", () => {});
```

- [ ] **Step 2: 跑测试确认失败；实现；跑测试确认通过**

- [ ] **Step 3: commit**

```bash
git commit -am "feat(reports): merge AI values without overwriting manual edits"
```

---

### Task 7: 权限核心

**Files:**
- Create: `apps/web/lib/reports/permissions-core.ts`，`permissions-core.test.ts`，`apps/web/lib/reports/permissions.ts`

**Interfaces:**
- Consumes: Task 4 的表和 `Level`
- Produces:
  ```ts
  type Facts = {
    user: { id: string; orgRole: "admin" | "rep"; departments: { id: string; role: "lead" | "member" }[] };
    deck: { ownerId: string; departmentId: string | null; visibility: "inherit" | "private" | "org" };
    grants: { principalKind: "user" | "department" | "role"; principalId: string; level: Level }[];
    space: SpaceSettings | null;
  };
  resolveLevel(f: Facts): Level | null
  type Action = "view" | "download" | "edit" | "addCollaborator" | "manage" | "shareExternal";
  can(level: Level | null, action: Action, ctx: { docDefaults: DocDefaults; space: SpaceSettings | null }): boolean
  levelFor(userId: string, orgId: string, deck: Deck): Promise<Level | null>   // permissions.ts，读库后调 resolveLevel
  requireLevel(userId, orgId, deck, action): Promise<Level>                    // 不满足时 throw new Error("forbidden")
  ```

- [ ] **Step 1: 写失败的测试 `permissions-core.test.ts`**

```ts
test("org admin is always manage", () => {});
test("owner is manage", () => {});
test("inherit: department member gets space defaultMemberLevel", () => {});
test("inherit: department lead gets manage", () => {});
test("private: department membership grants nothing, explicit grants still apply", () => {});
test("org visibility: any org member gets at least view", () => {});
test("multiple paths take the highest level", () => {});
test("space allowDownload=false caps download to view for non-managers", () => {});
test("no path returns null", () => {});
test("can(): shareExternal requires manage and space.allowExternalShare and docDefaults.externalShare", () => {});
test("can(): addCollaborator follows docDefaults.addCollaborators", () => {});
```

- [ ] **Step 2: 跑测试确认失败；实现 `permissions-core.ts`；跑测试确认通过**

等级顺序 `manage > edit > download > view`。空间上限只限制下载类能力（`download` 降为 `view`）和对外分享，不降低 `manage`/`edit`。

- [ ] **Step 3: 实现 `permissions.ts`（读 members、department_members、deck_permissions、space_settings 后调 `resolveLevel`）；typecheck；commit**

```bash
git commit -am "feat(reports): permission levels modelled on DingTalk Docs"
```

---

### Task 8: 汇报 AI：提示词、流式输出格式和解析器

**Files:**
- Create: `apps/web/lib/reports/stream.ts`，`stream.test.ts`，`apps/web/lib/ai/report.ts`
- Modify: `apps/web/lib/ai/client.ts`（`logRun` 的 `kind` 加 `"report"`），`apps/web/lib/db/schema.ts` 中对应联合类型

**Interfaces:**
- Consumes: `COPY_RULES`、`themeDesign(slug)`、Task 5 `sheetsToPrompt`、Task 1 类型
- Produces:
  ```ts
  type ReportEvent =
    | { type: "data"; values: DeckValue[]; charts: DeckChart[] }
    | { type: "slide"; index: number; markdown: string }
    | { type: "reply"; text: string }
    | { type: "error"; message: string };
  class ReportStreamParser { push(chunk: string): ReportEvent[]; end(): ReportEvent[] }
  streamReport(opts: { orgId: string; deckId: string; userId: string; theme: string; lang: string;
                       history: { role: "user" | "assistant"; content: string }[];
                       instruction: string; markdown: string; data: DeckData;
                       slideIndex: number | null; sources: SourceFile[] }): AsyncIterable<string>
  ```

**模型输出格式（本计划定死）：**
```
<data>{"values":[…DeckValue 无 edited…],"charts":[…]}</data>
<slide>
…一页 Markdown…
</slide>
<slide>…</slide>
<reply>给员工看的说明：大纲、标了哪些待补充、改的数字来自哪里</reply>
```
整份生成时输出全部页；`slideIndex` 非空时只输出一个 `<slide>`，替换那一页。

- [ ] **Step 1: 写失败的解析器测试**

```ts
test("emits data, slides in order, then reply", () => {});
test("tags split across chunk boundaries are handled", () => { /* 把完整输出按每 3 个字符切块 push */ });
test("a slide is emitted only when its closing tag arrives", () => {});
test("invalid JSON in <data> emits an error event and no data", () => {});
test("end() on a truncated stream emits error and does not emit the partial slide", () => {});
test("text outside tags is ignored", () => {});
```

- [ ] **Step 2: 跑测试确认失败；实现解析器；跑测试确认通过**

- [ ] **Step 3: 实现 `report.ts`**

`REPORT_SYSTEM` 包含：演讲型密度（每页 1 到 3 条，一页一个观点，放不下拆页）、结论先行结构（结论、进展、数据、风险、下一步）、数字只能写 `{{v:key}}`、算出来的数字只能用 `derived` 声明、没有来源写 `[[待补充：…]]`、`COPY_RULES`、上面的输出格式。主题规范作为第二个 system block 并设 `cache_control`（同 `reviseSystem`）。用 `anthropic().messages.stream`，`model: MODEL`，产出文本增量。`MOCK` 时按 40ms 间隔吐出一份固定样例（8 页、含 bar 图和待补充，可直接复用 Task 3 的样稿内容）。

- [ ] **Step 4: commit**

```bash
git commit -am "feat(ai): streaming report generation and output parser"
```

---

### Task 9: 存储和流式对话接口

**Files:**
- Create: `apps/web/lib/reports/store.ts`，`apps/web/app/api/reports/[id]/chat/route.ts`
- Modify: `apps/web/lib/publish.ts`（`createVersion` 多一个 `data?: DeckData` 参数写入 `deck_versions.data`；`renderDeckHtml` 多一个 `data?: DeckData`）

**Interfaces:**
- Consumes: Task 5 `validateValues`，Task 6 `mergeValues`，Task 7 `requireLevel`，Task 8 `streamReport`、`ReportStreamParser`
- Produces:
  ```ts
  loadDeckData(deckId: string): Promise<DeckData>
  loadSources(deckId: string): Promise<SourceFile[]>
  saveTurn(opts: { deck: Deck; org: Org; userId: string; instruction: string; slideIndex: number | null;
                   slides: string[]; values: DeckValue[]; charts: DeckChart[]; reply: string }): Promise<{ versionId: string; markdown: string; data: DeckData; notices: string[] }>
  POST /api/reports/[id]/chat   body { message: string; slideIndex: number | null; attachments: string[] }
    → text/event-stream，事件名同 ReportEvent.type，最后一个事件 { type: "done", markdown, data, notices }
  ```

- [ ] **Step 1: 实现 `store.ts`**

`saveTurn` 在一个事务里：`validateValues` → 读最新 `deck_values`（不是请求开始时的）→ `mergeValues` → 写 `deck_values`/`deck_charts` → 拼接 Markdown（slide 范围时只替换那一页）→ `createVersion(deck, org, markdown, userId, instruction, data)` → 写 assistant 消息。`notices` 包含 `dropped`、`corrected`、`sourceChanged` 的中文说明，以及 `findStyleProblems` 的结果。

- [ ] **Step 2: 实现接口**

鉴权用现有 session 帮助函数；`requireLevel(..., "edit")`；`kind !== "report"` 返回 404。先写 user 消息；边读模型流边 `parser.push` 并转发事件；流结束且无 `error` 时调 `saveTurn`；有 `error` 或异常时不写版本，发 `{type:"error"}`，并 `logRun` 记 failed。

- [ ] **Step 3: 在模拟模式下验证**

起 `WEBDECK_AI_MOCK=1` 开发服务器，登录后用浏览器控制台或 Playwright 发请求。
Expected: 依次收到 `data`、8 个 `slide`、`reply`、`done`；数据库 `deck_versions` 多一行且 `data` 非空；`deck_values` 有值。

- [ ] **Step 4: commit**

```bash
git commit -am "feat(reports): chat endpoint that streams, verifies and saves each turn"
```

---

### Task 10: 对话附件、发布和内嵌数据

**Files:**
- Create: `apps/web/app/api/reports/[id]/files/route.ts`
- Modify: `apps/web/lib/publish.ts`（`publishDeck` 第 51-60 行附近），`apps/web/lib/publish.test.ts`（新，测纯函数）

**Interfaces:**
- Produces:
  ```ts
  POST /api/reports/[id]/files   multipart file → { fileId, name, status }   (purpose "report"，不调用 extractCardsForFile)
  sameContent(v: { markdown: string; data: DeckData | null }, deck: { markdown: string }, data: DeckData | null): boolean
  reportEmbed(deck, departmentName, author, version, data): Record<string, unknown>   // 写进 webdeck-data
  ```

- [ ] **Step 1: 写 `sameContent` 的失败测试**

```ts
test("same markdown, different value → not same", () => {});
test("same markdown and equal data regardless of key order → same", () => {});
test("proposal (data null on both) compares markdown only", () => {});
```

- [ ] **Step 2: 实现 `sameContent`，`publishDeck` 改用它；测试通过**

- [ ] **Step 3: 附件接口**

复用 `MAX_FILE_BYTES`、`kindFromName`、现有存储写法（参照 `app/(admin)/knowledge/actions.ts`）；同步提取文字和 `sheets`，写 `knowledge_files`（`purpose: "report"`）和 `deck_sources`。权限 `edit`。

- [ ] **Step 4: 发布时嵌入数据**

汇报发布时 `renderDeckHtml` 传 `data` 和 `embedData: reportEmbed(...)`；内容为标题、部门名、时间段、作者、版本、发布时间、全部数字（含来源和手动修改记录）、图表定义，不含原文。外贸方案不嵌入。

- [ ] **Step 5: commit**

```bash
git commit -am "feat(reports): chat attachments, data-aware publish and embedded data"
```

---

### Task 11: 工作台界面

**Files:**
- Create: `apps/web/components/deck-preview.tsx`，`apps/web/components/report-studio.tsx`，`apps/web/app/(admin)/reports/page.tsx`，`reports/new/page.tsx`，`reports/[id]/page.tsx`，`reports/actions.ts`
- Modify: `apps/web/components/client.tsx`（`DeckEditor` 改用 `DeckPreview`，行为不变），`apps/web/components/admin-nav.tsx`（`NAV` 在"方案"后加 `{ href: "/reports", label: "汇报" }`），`apps/web/lib/i18n/dict/*.ts`（新文案的英文）

**Interfaces:**
- Consumes: Task 2 `buildDeck({ data })`，Task 9 接口，Task 10 附件接口，Task 4 `periodFor`
- Produces（server actions，均先 `requireLevel`）：
  ```ts
  createReport(formData: { departmentId; period; title }): redirect(`/reports/${id}`)   // theme = org 默认主题
  updateValue(deckId: string, key: string, value: number | string): Promise<DeckData>   // 写 edited，重算 derived
  setReportTheme(deckId: string, theme: string): Promise<void>
  submitReport(deckId: string): Promise<void>                                            // submitted_at = now
  ```

- [ ] **Step 1: 抽出 `DeckPreview`，编辑页回归**

把 `client.tsx` 第 105-115 行的 iframe 和放映/手机切换移到 `deck-preview.tsx`，props `{ html: string; mode: "read" | "present"; onSlideClick?: (index: number) => void; current?: number }`。
Run: 打开任一外贸方案编辑页，预览、切换、改字实时刷新都和改之前一样。

- [ ] **Step 2: 列表和新建页**

`/reports` 列出当前用户 `levelFor` 不为空的汇报，按部门、时间段筛选，显示草稿/已提交。`/reports/new` 选部门（默认上次用过的，存 cookie）和时间段（`periodFor` 预填，可改）。

- [ ] **Step 3: `ReportStudio` 组件**

工作台 `/reports/[id]` 占满整个视口（`fixed inset-0 bg-white text-black`，盖住后台的导航和米色背景），只保留一个极简顶栏：左边"← 汇报"返回，中间标题，右边"共享""提交""开始汇报"三个文字按钮。不显示后台的标签页栏；发布、版本放进"共享"和标题旁的一个文字菜单里。

左栏：三个标签（部门、时间段、主题；主题点开是 `themeIndex` 列表，调 `setReportTheme`）、消息列表（含附件名和 `notices`）、输入框（拖放文件 → 附件接口）、"正在改第 N 页 ✕"。
右栏：`DeckPreview`，收到 `slide` 事件时用已到达的页 + `data` 事件的数据重新 `buildDeck`，节流 150ms；底部缩略图；"开始汇报"新窗口打开 `/api/decks/[id]/preview?mode=present`；"提交"按钮调 `submitReport`。
数据表：选中某页时在预览右侧打开（不挡住当前页），列出该页 Markdown 中引用的全部 `v:` 和图表用到的 key：标签、值、来源（`销售数据.xlsx · 月度 · B5` / `Q3总结.docx · 第 2 页` / 公式）、手动修改标记（修改人、时间、原值）。derived 行只读。来源文件已不在 `deck_sources` 时，来源一栏显示"文件已删除"，数字保留。改值调 `updateValue`，返回后立刻重渲染。无 `edit` 权限时整个左栏和数据表只读。

- [ ] **Step 4: 手动验证（模拟模式）**

Expected: 新建 → 拖入一个 xlsx → 发一句话 → 右边一页页出现 → 点第 3 页 → 数据表出现 → 改一个数字 → 页面和图表同步变 → 再让 AI 重写第 3 页 → 改过的数字不变，对话里不报错。

- [ ] **Step 5: commit**

```bash
git commit -am "feat(reports): report studio with chat, live preview and data panel"
```

---

### Task 12: 部门设置和共享对话框

**Files:**
- Create: `apps/web/app/(admin)/settings/departments/page.tsx`，`settings/departments/actions.ts`，`apps/web/components/share-dialog.tsx`
- Modify: `apps/web/app/(admin)/settings/page.tsx`（入口），`apps/web/app/(admin)/reports/[id]/page.tsx`（共享按钮、水印、仅查看模式），`apps/web/app/(admin)/settings/actions.ts`（`docDefaults`）

**Interfaces:**
- Consumes: Task 7 `requireLevel`、`can`
- Produces（server actions）：
  ```ts
  saveDepartment({ id?, name, cadence }), archiveDepartment(id), setDepartmentMember(departmentId, userId, role | null)
  saveSpaceSettings(departmentId, { defaultMemberLevel, allowExternalShare, allowDownload, watermark })
  saveDocDefaults(DocDefaults)
  setVisibility(deckId, "inherit" | "private" | "org")
  grant(deckId, principal, level), revoke(deckId, permissionId)
  ```

- [ ] **Step 1: 部门设置页（仅组织管理员）**

部门列表（名称、周期、成员数），编辑成员和负责人，空间安全设置，公司默认设置表（spec 6.9 的五项，默认值照 spec）。

- [ ] **Step 2: 共享对话框**

搜索人、部门、角色并选等级；可见范围三选一；列出继承来的权限（灰色，注明来自哪个部门空间）。按钮可用性全部由 `can()` 决定。对外分享链接沿用现有 `PublishPanel`，但只有 `can(level, "shareExternal")` 时显示。

- [ ] **Step 3: 查看端限制**

`view` 等级：工作台和预览页隐藏下载、打印入口，iframe 内注入 `user-select:none` 和禁用右键。空间 `watermark` 开时，预览上叠加查看人姓名和日期的平铺水印（CSS 背景）。

- [ ] **Step 4: 手动验证**

用测试账号创建部门和第二个本地账号（只在本地 DB 中），分别验证：部门成员可看不可改；设私密后看不到；设组织内公开后可看；空间禁下载后无下载入口；非可管理者看不到对外分享。

- [ ] **Step 5: commit**

```bash
git commit -am "feat(reports): departments, space settings and sharing"
```

---

### Task 13: 端到端脚本和收尾

**Files:**
- Create: `scripts/e2e-report.mjs`（读取 `E2E_EMAIL`、`E2E_PASSWORD` 环境变量，不硬编码账号）
- Modify: `themes/README.md`（图表一节），`docs/superpowers/specs/…`（如实现中有偏离，在第 8 节补充）

- [ ] **Step 1: 写 e2e 脚本**

Playwright：登录 → 若无部门先建一个 → 新建汇报 → 上传 `examples/fixtures/report-source.xlsx`（新建的小样例）→ 发送"明天给老板做 Q3 汇报" → 等待第 1 页出现的时间记为 `firstSlideMs` → 等 `done` → 断言 8 页、含 `.wd-chart`、含 `.wd-todo` → 打开第 3 页数据表改一个值 → 断言预览文字变化 → 让 AI 重写第 3 页 → 断言改过的值仍在 → 提交 → 发布 → 打开 `/p/<slug>`，断言 `#webdeck-data` 存在且 JSON 里有 `edited` → 手机视口截图。另测一次中断：在流进行中关闭页面，断言版本数没增加。

- [ ] **Step 2: 跑全套校验**

```bash
npm test
npm run lint:themes
CHROMIUM_PATH=… npm run verify:themes
npm run typecheck -w web && npm run lint -w web && npm run build
WEBDECK_AI_MOCK=1 npm run dev   # 另一个终端
E2E_EMAIL=test@gmail.com E2E_PASSWORD=test1234 CHROMIUM_PATH=… node scripts/e2e-report.mjs
```
Expected: 全部通过；e2e 输出 `firstSlideMs` 小于 3000（模拟模式）。外贸方案编辑、生成、发布手动回归一遍。

- [ ] **Step 3: commit，开 PR**

```bash
git commit -am "test(reports): end-to-end report flow"
git push -u origin feat/report-studio
gh pr create --base feat/theme-library --title "汇报工作台" --body-file …   # Why 以用户目标开头
```
