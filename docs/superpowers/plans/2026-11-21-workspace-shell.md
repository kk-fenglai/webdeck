# 工作台外壳 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 登录后先进工程列表，点开工程进入汇报和方案共用的三栏创作区，整个后台换成用户给的浅色主题。

**Architecture:** 新主题的颜色用新的 Tailwind 变量，旧变量只留给落地页。一条主题检查规则（`lib/ui/theme-rules.ts`）加一个脚本，逐个文件检查有没有用旧颜色。后台页面都放在一个新外壳里（侧边栏加顶栏）。工程列表是一个纯函数选数据，页面只负责渲染。创作区是一个外框组件 `StudioShell`，汇报和方案各写一个组件往里填内容。两种工程的差别写在一张表 `STUDIO_KINDS` 里。方案原来那几个面板是服务端组件，作为插槽传进弹窗。

**Tech Stack:** Next.js 16 App Router、React 19、Tailwind v4（`@theme inline`）、`lucide-react`、`motion/react`、`node:test` 加 `tsx`、Playwright（`playwright-core`）。

**Spec:** `docs/superpowers/specs/2026-11-21-workspace-shell-design.md`（以下简称"设计"）。每个任务的实现者都要先读设计的 §4 和与本任务相关的小节。

## Global Constraints

- 新主题只用 10 个颜色：`#ffffff`、`#fcfcfc`、`#f3f3f3`、`#e8e8e8`、`#0d0d0d`、`#5d5d5d`、`#8f8f8f`、`rgba(0,0,0,0.1)`、`rgba(0,0,0,0.2)`、`#b7cdfa`。`#b7cdfa` 只用在发送按钮上。
- 字号只用 24/17/16/14/12 px。字重只用 400/500/600/700，700 只用于少数大标题。
- 可点击的控件一律胶囊形（`rounded-full`）。侧边栏导航项用 `rounded-[10px]`，侧边栏顶部的图标按钮用 `rounded-lg`。
- 阴影只有一处，输入框的 `.composer-shadow`：`0 0 0 1px rgba(0,0,0,0.04), 0 2px 8px 0 rgba(0,0,0,0.04), 0 4px 80px 8px rgba(0,0,0,0.024)`。
- 悬停只换底色，不加 `transition`。动画只有工程列表进场那一个，用户开启"减少动态效果"时关掉。
- 字体：Inter 用 `next/font/google` 在构建时下载、自己托管，运行时不请求 Google。中文用系统字体。字体栈是 `Inter, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", ui-sans-serif, system-ui, sans-serif`。
- 所有可见文字都过 `t()`。中文是源文本，英文写进 `lib/i18n/dict`。语言仍然存在 cookie 里。
- 落地页 `/`、公开页 `/p/`、汇报和方案页面本身的主题，外观都不能变。
- 权限检查不变：汇报用 `requireLevel` / `can()`，方案用 `ownDeck`。
- 地址不变：`/decks/<id>`、`/reports/<id>`，以及它们的 `?tab=` 参数（提醒邮件会链到 `?tab=analytics`）。
- 这台机器内存 3.7 GB。构建前先跑 `free -m`，available 低于 1.5 GB 就不构建。同一时间只跑一个构建，并套上 `systemd-run --user --scope -q -p MemoryMax=1500M -p MemorySwapMax=256M -p CPUWeight=30`。子代理不能并行构建。
- 本地测试账号 `test@gmail.com` / `test1234` 只能出现在环境变量或本地文件里，不要写进代码。
- 每个任务的检查：`npm test`（在仓库根目录）、`npm run typecheck -w web`、`npm run lint -w web`，以及本任务指定的主题检查和截图。

## Review Focus

1. **长标题和很多页。** 工程名 120 字、页数 30 页时，顶栏、左栏、卡片不能撑破或横向滚动，要截断加省略号。（Task 4、Task 6）
2. **只有查看权限的人打开汇报。** 输入框、数据表编辑、提交、主题切换都不可用；能不能下载、开始汇报按 `can()` 判断。（Task 7）
3. **新建汇报时文件上传失败，或者用户中途离开。** 第一轮对话没发出去，汇报仍然以"草稿"出现在列表里。再次打开时不会重复发送，失败的附件不会被当成已上传。（Task 5）
4. **1024px 以下。** 外壳显示菜单按钮；创作区的左栏和右栏变成抽屉，画布占满屏幕；工程列表的输入框宽度是视口宽度减去 24px。（Task 3、Task 6）
5. **旧链接。** `/decks/<id>?tab=analytics|publish|languages|versions|settings`、`?pick=`、`?published=1`、`?restored=N`、`/reports?department=X`、`/decks`、`/reports`，都要打开对应的位置。（Task 4、Task 6、Task 8）

---

## 文件结构

| 文件 | 负责什么 |
|---|---|
| `apps/web/app/globals.css` | 新主题的变量和组件类。旧变量和旧 `.lang` 样式只留给 `.landing` |
| `apps/web/app/layout.tsx` | 用 Inter 替换 Schibsted 作为 `--font-sans`。旧字体变量留给落地页 |
| `apps/web/lib/ui/theme-rules.ts` + `.test.ts` | `themeViolations(source)`：找出旧颜色变量、不在 10 色以内的颜色、旧字体类 |
| `apps/web/scripts/check-theme.mjs` | 对给定路径跑 `themeViolations`，有问题就以非零码退出 |
| `apps/web/components/shell/*` | `AppSidebar`、`AppTopbar`、`MobileNav` |
| `apps/web/app/(admin)/layout.tsx` | 用新外壳包住所有后台页面 |
| `apps/web/lib/projects.ts` + `.test.ts` | `ProjectCard` 类型，`selectProjects`、`projectSubtitle`、`projectHref` 三个纯函数 |
| `apps/web/lib/projects-query.ts` | `loadProjects(m)`：查库，组装成 `ProjectCard[]` |
| `apps/web/app/(admin)/home/page.tsx` | 工程列表页 |
| `apps/web/components/home/*` | `Composer`、`ProjectGrid`、`ProjectFilters` |
| `apps/web/lib/studio-kinds.ts` + `.test.ts` | `STUDIO_KINDS` 表和 `resolveStudioQuery` |
| `apps/web/components/studio/*` | `StudioShell`、`Canvas`、`PageList`、`Dialog`、`MoreMenu`、`PanelComposer` |
| `apps/web/components/report-studio.tsx` | 改成基于 `StudioShell` |
| `apps/web/components/proposal-studio.tsx` | 新建，方案的创作区 |
| `apps/web/app/(admin)/decks/[id]/page.tsx` | 改成渲染 `ProposalStudio`，各面板作为插槽传入 |

要删除的：`components/admin-nav.tsx`、`DeckEditor`（`components/client.tsx`）、`components/report-preview.tsx`，以及 `globals.css` 里的 `.bw` 规则。每个文件在最后一个引用它的任务里删掉。

---

### Task 1: 主题底座和主题检查

**Files:**
- Create: `apps/web/lib/ui/theme-rules.ts`、`apps/web/lib/ui/theme-rules.test.ts`、`apps/web/scripts/check-theme.mjs`
- Modify: `apps/web/app/globals.css`、`apps/web/app/layout.tsx`、`apps/web/components/landing/landing.tsx`（根元素加 `landing` 类；4 处 `*-line` 改成 `*-rule`）、`apps/web/package.json`（加脚本 `"check:theme": "node --import tsx scripts/check-theme.mjs"`）

**Interfaces:**
- Produces:
  - `themeViolations(source: string): { line: number; match: string; rule: "old-token" | "color" | "old-font" }[]`
  - Tailwind 颜色：`background`、`sidebar`、`surface`、`hover`、`text`、`muted`、`placeholder`、`line`、`line-strong`、`send`
  - CSS 类：`.composer-shadow`
  - 重写后的组件类：`.btn-primary`、`.btn-ghost`（次按钮）、`.btn-danger`、`.input`、`.card`、`.note`、`.note-warn`、`.label`、`.pill`、`.link`、`.bar`、`.lang`

- [ ] **Step 1: 写失败的测试 `lib/ui/theme-rules.test.ts`**

```ts
test("flags old palette tokens", () => {
  const v = themeViolations(`<div className="bg-paper text-ink border-flame">`);
  assert.deepEqual(v.map((x) => x.match), ["bg-paper", "text-ink", "border-flame"]);
  assert.ok(v.every((x) => x.rule === "old-token"));
});
test("flags colors outside the ten", () => {
  assert.deepEqual(themeViolations(`style={{ color: "#16140f" }}`).map((x) => x.match), ["#16140f"]);
  assert.deepEqual(themeViolations(`bg-[#e8692e] text-black`).map((x) => x.match), ["#e8692e", "text-black"]);
});
test("allows the ten colors and new tokens", () => {
  assert.deepEqual(themeViolations(`bg-surface hover:bg-hover text-muted border-line-strong bg-[#f3f3f3] rgba(0,0,0,0.1) bg-white text-white`), []);
});
test("flags old font utilities", () => {
  assert.deepEqual(themeViolations(`font-serif font-mono font-display h-serif`).map((x) => x.rule), ["old-font", "old-font", "old-font", "old-font"]);
});
test("reports 1-based line numbers", () => {
  assert.equal(themeViolations("ok\nbg-sand")[0].line, 2);
});
```

旧变量名单：`paper chalk sand linen card ink soot body stone ash dust rust rust-deep ember flame rule`。前缀可以是 `bg- text- border- ring- divide- placeholder- outline- from- to- via- fill- stroke- decoration-`，后面可以带 `/<数字>`。`text-black` 和 `bg-black` 也算违规，因为不在 10 色里；`white` 允许。

- [ ] **Step 2: 运行，确认测试失败**

Run: `npm test -- --test-name-pattern="flags|allows|reports"`（在仓库根目录）
Expected: FAIL，报 `themeViolations` 未定义。

- [ ] **Step 3: 在 `lib/ui/theme-rules.ts` 实现 `themeViolations`**

用正则逐行扫描。十六进制颜色和 `rgba(...)` 先归一化（小写、去空格），再和 10 色比较。

- [ ] **Step 4: 运行，确认测试通过**

Run: 同 Step 2。Expected: PASS。

- [ ] **Step 5: 写 `scripts/check-theme.mjs`**

参数是一组文件或目录，只扫描 `.tsx`、`.ts`、`.css`。每个违规打印一行 `path:line rule match`，有违规就以退出码 1 结束。永远跳过 `components/landing/**` 和 `app/p/**`。`app/globals.css` 里 `.landing` 作用域之内的块也跳过。

- [ ] **Step 6: 主题变量和组件类**

在 `globals.css` 的 `@theme inline` 里：
- 加上设计 §4 的 10 个新颜色变量（名字见 Interfaces）。
- 把旧的 `--color-line` 改名为 `--color-rule`。
- `--font-sans` 换成 `var(--font-inter), "PingFang SC", "Microsoft YaHei", "Noto Sans SC", ui-sans-serif, system-ui, sans-serif`。
- 旧字体保留为 `--font-landing-sans`，值是原来 `--font-sans` 的值，落地页用。
- `html`、`body` 的底色改成 `#ffffff`，文字色改成 `#0d0d0d`。

组件类和 `.lang`：
- 旧的 `.lang` 三条规则改成 `.landing .lang ...`。
- 新的 `.lang` 按设计 §4 写。
- 加上 `.composer-shadow`。
- `@layer components` 里的类按新主题重写取值：
  - `.btn-primary`：44px 高、胶囊形、`#0d0d0d` 底白字、14px 600。
  - `.btn-ghost`：同尺寸、白底、`line-strong` 边框，悬停 `surface`。
  - `.btn-danger`：同 `.btn-ghost`，文字 `#0d0d0d`。危险靠文案表达，不靠颜色。
  - `.input`：40px 高、胶囊形、`line` 边框，左右内边距 16px。
  - `.card`：`rounded-2xl`、`line` 边框、白底、内边距 24px。
  - `.note`：`surface` 底、`rounded-2xl`、14px。
  - `.note-warn`：同 `.note`，加 600 字重。
  - `.label`：12px、`muted`、500。
  - `.pill`：胶囊形、`line-strong` 边框、12px、500、`muted`。
  - `.link`：下划线、`underline-offset-2`。
  - `.bar`：底色 `surface`，`> i` 用 `#0d0d0d`。
  - 删掉 `.eyebrow`、`.h-serif`、`.card-dark`、`.btn-accent`。

`layout.tsx`：
- 加 `Inter({ variable: "--font-inter", subsets: ["latin"], weight: ["400","500","600","700"] })`。
- `body` 的类改成 `flex min-h-full flex-col bg-background font-sans text-text`。
- 保留现有的 `suppressHydrationWarning`。
- 原来四个字体变量仍挂在 `<html>` 上。

`landing.tsx`：
- 根元素加 `landing` 类，并加 `style={{ fontFamily: "var(--font-landing-sans)" }}`，或者在 `globals.css` 里写 `.landing { font-family: var(--font-landing-sans); background:#f2eee6; color:#16140f }`。
- 4 处 `border-line` / `bg-line` 改成 `*-rule`。

- [ ] **Step 7: 确认落地页没变**

改之前先在 `main` 分支截一张落地页的图，改之后再截一张，用 1280×800 和 390×844 两个尺寸，存到 scratchpad。

Run: 用一个只放在 scratchpad 里的 Playwright 脚本截 `http://100.79.95.29:3000/`，前后两张图并排人工对比。
Expected: 前后外观一致。

- [ ] **Step 8: 跑全部检查并提交**

Run: `npm test && npm run typecheck -w web && npm run lint -w web && npm run check:theme -w web -- app/globals.css`
Expected: 全部通过，`check:theme` 输出为空。

```bash
git add apps/web/lib/ui apps/web/scripts/check-theme.mjs apps/web/app/globals.css apps/web/app/layout.tsx apps/web/components/landing/landing.tsx apps/web/package.json
git commit -m "feat(ui): workspace theme tokens, Inter, theme lint; landing keeps its palette"
```

---

### Task 2: 应用外壳

**Files:**
- Create: `apps/web/components/shell/nav.ts`、`apps/web/components/shell/app-sidebar.tsx`、`apps/web/components/shell/app-topbar.tsx`
- Modify: `apps/web/app/(admin)/layout.tsx`、`apps/web/components/i18n.tsx`（`LangSwitch` 不变，样式由新 `.lang` 提供）、`apps/web/lib/i18n/dict`（新文案）
- Delete: `apps/web/components/admin-nav.tsx`

**Interfaces:**
- Consumes: Task 1 的颜色变量和 `.lang`。
- Produces:
  - `NAV: { href: string; label: string; icon: LucideIcon; match: (path: string, search: URLSearchParams) => boolean }[]`，在 `components/shell/nav.ts` 里
  - `<AppSidebar org={{ name }} user={{ name, email, role }} logout={serverAction} />`
  - `<AppTopbar />`

- [ ] **Step 1: 写 `nav.ts`**

导航项按顺序排列（设计 §6.1）：

| 文案 | 地址 | 图标 |
|---|---|---|
| 新建工程 | `/home#new` | `SquarePen` |
| 最近 | `/home` | `Clock` |
| 我的工程 | `/home?view=mine` | `FolderOpen` |
| 分享给我的 | `/home?view=shared` | `Users` |
| 看板 | `/dashboard` | `LayoutDashboard` |
| 知识库 | `/knowledge` | `BookOpen` |
| 设置 | `/settings` | `Settings` |

"最近"只在 `/home` 且没有 `view` 参数时高亮。

- [ ] **Step 2: 写 `AppSidebar` 和 `AppTopbar`**

照设计 §6.1 和用户给的规范：
- 侧边栏：`hidden lg:flex h-full w-[260px] shrink-0 flex-col border-r border-line bg-sidebar`。
- 品牌行：`h-[52px]`，左边"WebDeck"加 `ChevronDown`，下拉里显示组织名；右边是 `PanelLeft` 收起按钮，点了把侧边栏收起，状态存在 localStorage，读写都包 try/catch。
- 导航项：`flex h-9 items-center gap-1.5 rounded-[10px] px-2.5 text-sm tracking-[-0.15px] hover:bg-hover`，高亮的那项用 `bg-hover`。
- 底部：`mt-auto border-t border-line p-5`，显示首字母头像、名字、角色。点开是一个菜单，里面有"退出"。
- 顶栏：`flex h-[61px] shrink-0 items-center px-4`。1024px 以下，左边是 `Menu` 按钮，点开从左侧滑出同一个侧边栏作为抽屉，中间是"WebDeck"。右边是 `ml-auto`，放 `LangSwitch`。

- [ ] **Step 3: 重写 `(admin)/layout.tsx`**

结构：`<div className="flex h-screen w-full overflow-hidden bg-background text-text">`。里面先放 `<AppSidebar/>`，再放 `<div className="relative flex min-w-0 flex-1 flex-col">`，其中依次是 `<AppTopbar/>` 和 `<main className="min-h-0 flex-1 overflow-y-auto px-6 pb-12 lg:px-10"><div className="mx-auto max-w-[1120px]">{children}</div></main>`。

删除 `admin-nav.tsx`。创作区仍是 `fixed inset-0 z-50`，会盖在外壳上面，这一步不用处理。

- [ ] **Step 4: 检查**

Run: `npm run typecheck -w web && npm run lint -w web && npm run check:theme -w web -- components/shell "app/(admin)/layout.tsx"`
Expected: 全部通过。

截图：在开发服务器上登录后打开 `/dashboard`，用 1280×800 和 390×844 两个尺寸各截一张，在 390 宽度下再点开抽屉截一张。看三点：侧边栏是 260px；1024px 以下侧边栏隐藏、出现菜单按钮；EN / 中文 开关是胶囊形。

- [ ] **Step 5: Commit** `feat(ui): app shell with sidebar and topbar`

---

### Task 3: 工程列表的数据

**Files:**
- Create: `apps/web/lib/projects.ts`、`apps/web/lib/projects.test.ts`、`apps/web/lib/projects-query.ts`

**Interfaces:**
- Produces:

```ts
export type ProjectCard = {
  id: string; kind: "report" | "proposal"; title: string; theme: string; lang: string;
  updatedAt: Date; ownerId: string; ownerName: string;
  /** Markdown of the first slide (frontmatter kept), for the thumbnail. */
  cover: string;
  status:
    | { kind: "proposal"; published: boolean; opens: number }
    | { kind: "report"; departmentId: string | null; department: string | null; period: string | null; submitted: boolean };
};
export type ProjectView = "recent" | "mine" | "shared";
export type ProjectFilter = { kind?: "report" | "proposal"; departmentId?: string; period?: string };
export function selectProjects(cards: ProjectCard[], view: ProjectView, me: string, filter: ProjectFilter): ProjectCard[];
export function projectSubtitle(card: ProjectCard, t: T): string;
export function projectHref(card: Pick<ProjectCard, "id" | "kind">): string;
export function parseProjectQuery(sp: Record<string, string | undefined>): { view: ProjectView; filter: ProjectFilter };
// projects-query.ts
export async function loadProjects(m: Membership): Promise<ProjectCard[]>;
```

- [ ] **Step 1: 写失败的测试 `lib/projects.test.ts`**

测试数据：
- 两份方案：`p1` 归 me，已发布，打开 5 次；`p2` 归 other，草稿。
- 两份汇报：`r1` 归 me，销售部 `2026-Q3`，已提交；`r2` 归 other，研发部 `2026-11`，草稿。
- `updatedAt` 依次递减。

```ts
test("recent lists everything, newest first", () => assert.deepEqual(ids(selectProjects(all, "recent", "me", {})), ["p1", "r1", "p2", "r2"]));
test("mine lists only my projects", () => assert.deepEqual(ids(selectProjects(all, "mine", "me", {})), ["p1", "r1"]));
test("shared lists others' projects", () => assert.deepEqual(ids(selectProjects(all, "shared", "me", {})), ["p2", "r2"]));
test("kind filter", () => assert.deepEqual(ids(selectProjects(all, "recent", "me", { kind: "report" })), ["r1", "r2"]));
test("department and period filters apply to reports only", () => {
  assert.deepEqual(ids(selectProjects(all, "recent", "me", { departmentId: "sales" })), ["r1"]);
  assert.deepEqual(ids(selectProjects(all, "recent", "me", { period: "2026-11" })), ["r2"]);
});
test("subtitle", () => {
  const t = makeT("zh");
  assert.equal(projectSubtitle(p1, t), "已发布 · 打开 5 次");
  assert.equal(projectSubtitle(p2, t), "草稿");
  assert.equal(projectSubtitle(r1, t), "销售部 · 2026-Q3 · 已提交");
  assert.equal(projectSubtitle(r2, t), "研发部 · 2026-11 · 草稿");
});
test("href", () => { assert.equal(projectHref(p1), "/decks/p1"); assert.equal(projectHref(r1), "/reports/r1"); });
test("query parsing keeps old /reports?department= links working", () => {
  assert.deepEqual(parseProjectQuery({ type: "report", department: "sales" }), { view: "recent", filter: { kind: "report", departmentId: "sales" } });
  assert.deepEqual(parseProjectQuery({ view: "bogus" }).view, "recent");
});
```

一个筛选条件都没给时，部门和时间段筛选不影响方案。只要给了 `departmentId` 或 `period`，方案就会被排除。

- [ ] **Step 2: 运行，确认测试失败**（`npm test`，报模块不存在）

- [ ] **Step 3: 实现 `projects.ts`**

新文案写进英文词典：`已发布 · 打开 {n} 次`、`草稿`、`已提交`。

- [ ] **Step 4: 运行，确认测试通过**

- [ ] **Step 5: 实现 `projects-query.ts`**

- 方案：复用 `deckListForOrg(orgId)`。
- 汇报：沿用 `app/(admin)/reports/page.tsx` 里的查询，带上部门名，用 `levelFor` 过滤掉没权限的。
- `cover`：用 `@webdeck/deck` 的 `splitSlides` 取第一页。frontmatter 原样保留，这样主题和标题能正确渲染。
- 结果最多保留 60 条，按 `updatedAt` 倒序。

这个文件不写单元测试，Task 4 的截图会覆盖它。

- [ ] **Step 6: Commit** `feat(projects): project card model, selection and loader`

---

### Task 4: 工程列表页

**Files:**
- Create: `apps/web/app/(admin)/home/page.tsx`、`apps/web/components/home/project-grid.tsx`、`apps/web/components/home/project-filters.tsx`、`apps/web/components/home/cover.tsx`
- Modify: `apps/web/app/(auth)/login/page.tsx:22-23,44,63`（默认 `next` 从 `/dashboard` 改成 `/home`）、`apps/web/app/(admin)/decks/page.tsx`、`apps/web/app/(admin)/reports/page.tsx`（两个都改成 `redirect`）、`apps/web/app/onboarding/page.tsx`（完成后跳到 `/home`）、`apps/web/app/(admin)/dashboard/page.tsx` 里指向 `/decks`、`/reports` 的链接

**Interfaces:**
- Consumes: Task 3 的 `loadProjects`、`selectProjects`、`parseProjectQuery`、`projectSubtitle`、`projectHref`。
- Produces: `/home` 页面，里面有 `id="new"` 的输入框位置。Task 5 往这里放 `<Composer/>`，本任务先放一个只显示占位文字的同款输入框。

- [ ] **Step 1: 两个旧列表页改成跳转**

- `/decks` 跳到 `/home?type=proposal`。
- `/reports?department=X&period=Y` 跳到 `/home?type=report&department=X&period=Y`。

- [ ] **Step 2: 写 `/home` 页面**

- 欢迎语"今天要做什么？"：`text-2xl font-normal leading-7`，外面包 `motion.div`，`initial={{opacity:0,y:8}} animate={{opacity:1,y:0}} transition={{duration:0.35,ease:"easeOut"}}`，用 `useReducedMotion` 在减少动态效果时关掉。
- 下面是输入框的位置，宽 `max-w-3xl`。
- 再下面是 `ProjectFilters`：一排胶囊链接，分"全部 / 汇报 / 方案"、部门下拉、时间段下拉。部门和时间段的选项来自汇报卡片里出现过的值。选中的胶囊用 `bg-surface`。所有筛选都写在 URL 参数里。
- 然后是 `ProjectGrid`。没有工程时，只显示一行 14px 的 `muted` 文字"还没有工程。在上面说一句要做什么。"

- [ ] **Step 3: 写 `Cover` 和 `ProjectGrid`**

- `Cover`：在服务端用 `buildDeck(card.cover, { meta: { title, lang, theme }, brand })` 生成 HTML，放进一个 `iframe srcdoc`。iframe 加 `loading="lazy"`、`tabIndex={-1}`、`pointer-events-none`。iframe 按 1280×720 渲染，再用 CSS `scale` 缩放到卡片宽度。外框是 `aspect-[16/10] rounded-xl border border-line overflow-hidden`。
- 卡片：上面是缩略图；下面是标题（14px，单行省略）；再下面一行 12px `muted`，内容是"类型 · 副标题 · 修改时间"。整张卡片是指向 `projectHref` 的 `<Link>`，悬停时缩略图边框变成 `line-strong`。
- 网格：`grid gap-5 sm:grid-cols-2 lg:grid-cols-3`。

- [ ] **Step 4: 改登录后的默认跳转，修旧链接**

- 登录、新手引导之后都默认跳到 `/home`。
- 看板里的"新建方案"按钮改成指向 `/home#new`。

- [ ] **Step 5: 检查**

Run: `npm run typecheck -w web && npm run lint -w web && npm run check:theme -w web -- "app/(admin)/home" components/home`

截图用 1280×800 和 390×844，覆盖这几种情况：
- `/home`
- `/home?view=mine`
- `/home?type=report`
- 一份标题 120 字的工程（Review Focus 1）

再用 curl 确认跳转：`/decks` 返回 307 并跳到 `/home?type=proposal`；`/reports?department=X` 跳到 `/home?type=report&department=X`。

- [ ] **Step 6: Commit** `feat(home): project chooser replaces the dashboard as the landing page after login`

---

### Task 5: 用输入框新建工程

**Files:**
- Create: `apps/web/components/home/composer.tsx`、`apps/web/lib/first-turn.ts`、`apps/web/lib/first-turn.test.ts`
- Modify: `apps/web/app/(admin)/reports/actions.ts`（新增 `startReport`；`createReport` 改为内部调用它）、`apps/web/app/(admin)/decks/actions.ts`（`generateDeck` 支持 `from=home`）、`apps/web/app/(admin)/home/page.tsx`（放入 `<Composer/>`）、`apps/web/components/report-studio.tsx`（挂载时自动发出第一轮）

**Interfaces:**
- Produces:

```ts
// reports/actions.ts
export async function startReport(input: { departmentId: string; period: string; title?: string }): Promise<{ id: string } | { error: string }>;
// lib/first-turn.ts — sessionStorage handoff from the composer to the studio
export type FirstTurn = { message: string; attachments: { id: string; name: string }[] };
export function firstTurnKey(deckId: string): string;              // "webdeck:first:<id>"
export function saveFirstTurn(store: Pick<Storage, "setItem">, deckId: string, turn: FirstTurn): void;
export function takeFirstTurn(store: Pick<Storage, "getItem" | "removeItem">, deckId: string): FirstTurn | null; // reads once, removes, tolerates bad JSON
```

- `<Composer departments={{ id: string; name: string; period: string }[]} defaultDepartment={string | null} defaultKind={"report" | "proposal"} aiAvailable={boolean} />`
- 用一个 cookie `project_kind`（`report` 或 `proposal`）记住上次选的类型。

- [ ] **Step 1: 写失败的测试 `lib/first-turn.test.ts`**

```ts
test("round trip and single use", () => {
  const s = memoryStorage();
  saveFirstTurn(s, "d1", { message: "做 Q3 汇报", attachments: [{ id: "f1", name: "a.xlsx" }] });
  assert.deepEqual(takeFirstTurn(s, "d1"), { message: "做 Q3 汇报", attachments: [{ id: "f1", name: "a.xlsx" }] });
  assert.equal(takeFirstTurn(s, "d1"), null);
});
test("bad JSON is dropped", () => { const s = memoryStorage({ "webdeck:first:d1": "{" }); assert.equal(takeFirstTurn(s, "d1"), null); assert.equal(s.getItem("webdeck:first:d1"), null); });
test("empty message is dropped", () => { const s = memoryStorage(); saveFirstTurn(s, "d1", { message: "  ", attachments: [] }); assert.equal(takeFirstTurn(s, "d1"), null); });
```

- [ ] **Step 2: 运行，确认失败。实现 `first-turn.ts`。运行，确认通过。**

- [ ] **Step 3: 写 `startReport`**

把 `createReport` 里的校验和插入逻辑移进 `startReport`，包括部门属于本组织且未归档、时间段非空、设置 `report_dept` cookie。`startReport` 返回 `{ id }`，出错时返回 `{ error }`，不做跳转。`createReport` 改为调用 `startReport`，再按原来的方式跳转。

- [ ] **Step 4: 写 `Composer`**

样式按设计 §4 的胶囊输入框：`composer-shadow`，高 52px，1024px 以下 48px。从左到右依次是：
- 类型开关：一个小 `.lang` 开关，两个选项"汇报"和"方案"。
- "+" 按钮：只在汇报模式下显示。
- 输入框，占位文字"说一句要做的汇报或方案，拖入 Word、Excel、PDF…"。
- 发送按钮：`bg-send`，`ArrowUp` 图标。

选汇报时，按发送：
1. 输入框下面展开一行，有两个 `.input` 下拉框，分别选部门和时间段，默认值来自 props，还有一个"开始"按钮。
2. 点"开始"后调用 `startReport`。
3. 依次把文件 POST 到 `/api/reports/<id>/files`。上传失败的文件不带上，只在输入框下方显示失败的文件名。
4. 调用 `saveFirstTurn(sessionStorage, id, …)`，再 `router.push('/reports/<id>')`。
5. 组织里还没有部门时，不展开这一行，而是显示"先在 设置 → 部门 里建部门"，链到 `/settings/departments`。

选方案时，按发送：
1. 用 `<form action={generateDeck}>` 提交，带隐藏字段 `brief`、`lang`（界面语言是 `en` 时用 `en`，否则用 `zh-CN`）、`from=home`。`cardIds` 不传，`retrieveCards` 会自己按简介挑选。
2. 等待期间，用 `useFormStatus` 把输入框换成"正在生成…"，所有按钮不可点。
3. AI 不可用时，发送按钮换成一个链接"填写表单新建"，指向 `/decks/new`。

拖入文件：在汇报模式下，整个输入框都接受拖放。

- [ ] **Step 5: `generateDeck` 支持 `from=home`**

带 `from=home` 时，所有 `redirect("/decks/new?error=…")` 改成 `redirect("/home?error=…")`。`/home` 页在输入框下方用 `.note-warn` 显示这个错误，内容过 `translateMsg`。

- [ ] **Step 6: 创作区挂载时自动发出第一轮**

在 `ReportStudio` 里加一个只跑一次的 `useEffect`：`takeFirstTurn(sessionStorage, deck.id)` 拿到内容，并且 `messages.length === 0` 时，调用 `send(turn.message, turn.attachments, null)`。sessionStorage 不可用时整段跳过。读写都包 try/catch。

- [ ] **Step 7: 检查**

开发服务器开 `WEBDECK_AI_MOCK=1`，用测试账号登录，走两遍：
- 选"汇报"，拖入 `examples/fixtures/report-source.xlsx`，输入一句话，选部门，点开始。应该进入 `/reports/<id>`，第一轮自动发出，几页内容一页一页地出现。刷新页面后，第一轮不再重复发送。
- 选"方案"，输入一句话。应该看到"正在生成…"，然后进入 `/decks/<id>?generated=1&pick=…`。

上传失败的情况（Review Focus 3）：把 `MAX_FILE_BYTES` 临时调小，或者传一个空文件。这时汇报仍然被创建，只是附件里不含失败的文件。

- [ ] **Step 8: Commit** `feat(home): composer creates reports and proposals`

---

### Task 6: 创作区外框

**Files:**
- Create: `apps/web/lib/studio-kinds.ts`、`apps/web/lib/studio-kinds.test.ts`、`apps/web/components/studio/studio-shell.tsx`、`apps/web/components/studio/canvas.tsx`、`apps/web/components/studio/page-list.tsx`、`apps/web/components/studio/dialog.tsx`、`apps/web/components/studio/more-menu.tsx`、`apps/web/components/studio/panel-composer.tsx`
- Modify: `apps/web/components/deck-preview.tsx`（删掉 `variant="admin"` 那种带圆角和阴影的外框，只保留素的；加一个只显示某一页的放映模式）

**Interfaces:**
- Produces:

```ts
// lib/studio-kinds.ts
export type StudioKind = "report" | "proposal";
export type PanelKey = "ai" | "data" | "text" | "analytics";
export type DialogKey = "publish" | "share" | "languages" | "versions" | "theme" | "info";
export const STUDIO_KINDS: Record<StudioKind, { panels: { key: PanelKey; label: string }[]; more: { key: DialogKey | "download" | "pdf" | "delete"; label: string }[]; primary: string }>;
export function resolveStudioQuery(kind: StudioKind, sp: Record<string, string | undefined>): { panel: PanelKey; dialog: DialogKey | null; notice: { key: string; vars?: Record<string, string> } | null };
```

- `<StudioShell back={{ href, label }} title subtitle actions={ReactNode} pages={string[]} current={number | null} onSelect={(i: number) => void} assets?={ReactNode} canvas={ReactNode} panels={{ key: PanelKey; label: string; body: ReactNode }[]} panel={PanelKey} onPanel={(k: PanelKey) => void} composer={ReactNode} />`
- `<Canvas html={string} mode={"present" | "read"} onMode current={number | null} onSelect viewOnly watermark />`
- `<Dialog open onClose title>{children}</Dialog>`
- `<MoreMenu items={{ key: string; label: string; onSelect?: () => void; href?: string; danger?: boolean }[]} />`
- `<PanelComposer value onChange onSubmit disabled placeholder selectedLabel={string | null} onClearSelected onFiles?={(f: FileList) => void} attachments?={ReactNode} busy />`

`STUDIO_KINDS` 的内容，照设计 §6.4 的表：
- **report**：
  - panels：AI、数据。
  - more：版本、下载、换个风格、汇报信息、删除。
  - primary：开始汇报。
- **proposal**：
  - panels：AI、文字、客户看了什么。
  - more：多语言、版本、换个风格、导出 PDF、方案信息。
  - primary：发布。

- [ ] **Step 1: 写失败的测试 `lib/studio-kinds.test.ts`**

```ts
test("default panel is ai", () => assert.deepEqual(resolveStudioQuery("proposal", {}), { panel: "ai", dialog: null, notice: null }));
test("old tab=analytics opens the analytics panel", () => assert.equal(resolveStudioQuery("proposal", { tab: "analytics" }).panel, "analytics"));
test("old tab=edit maps to ai", () => assert.equal(resolveStudioQuery("proposal", { tab: "edit" }).panel, "ai"));
test("old tabs open dialogs", () => {
  for (const [tab, dialog] of [["publish", "publish"], ["languages", "languages"], ["versions", "versions"], ["settings", "info"]] as const)
    assert.equal(resolveStudioQuery("proposal", { tab }).dialog, dialog);
});
test("pick opens the theme dialog", () => assert.equal(resolveStudioQuery("proposal", { pick: "signal,vault" }).dialog, "theme"));
test("notices from server actions", () => {
  assert.deepEqual(resolveStudioQuery("proposal", { tab: "publish", published: "1" }).notice, { key: "已发布" });
  assert.deepEqual(resolveStudioQuery("proposal", { tab: "versions", restored: "3" }).notice, { key: "已回退到第 {n} 版", vars: { n: "3" } });
});
test("report has no analytics panel", () => assert.equal(resolveStudioQuery("report", { tab: "analytics" }).panel, "ai"));
```

- [ ] **Step 2: 运行，确认失败。实现。运行，确认通过。**

- [ ] **Step 3: 写 `StudioShell` 及其子组件**

照设计 §6.4 的尺寸。

- 根元素：`fixed inset-0 z-50 flex flex-col bg-background text-text`。
- 顶栏：`h-[52px] border-b border-line`。
  - 左边依次是 `ArrowLeft` 返回按钮（`rounded-full size-9`）、工程名（14px 600，单行省略）、副标题（12px `muted`，1024px 以下隐藏）。
  - 右边是 `actions`。
- 左栏：`w-[220px] bg-sidebar border-r border-line`。
  - "页面"小标题（12px `muted`）。
  - `PageList`：页码加标题，`rounded-[10px] h-9`，选中项用 `bg-hover`，单行省略，可以滚动。
  - `assets` 插槽。
- 画布：`flex-1 bg-surface`。
  - 右上角是"放映 / 文章"的 `.lang` 开关。
  - `Canvas` 复用 `DeckPreview` 的素外框：放映模式按 16:9 居中，白底 `border-line`；文章模式按手机宽度 390px 居中。
- 右栏：`w-[320px] border-l border-line`。
  - 顶部是 `.lang` 样式的面板开关。
  - 中间是当前面板的内容，可以滚动。
  - 底部是 `composer` 插槽，只在 AI 面板时显示。
- 1024px 以下：左栏和右栏都隐藏。顶栏加两个按钮，`PanelLeft` 打开页面抽屉，`MessageSquare` 打开工具抽屉。抽屉从对应一侧滑出，背后有一层半透明遮罩 `bg-[rgba(0,0,0,0.2)]`（在 10 色以内）。
- `Dialog`：用原生 `<dialog>` 加 `showModal()`。白底，`rounded-2xl border border-line`，宽 `min(640px, 100vw - 32px)`，最大高度 `85vh`，内容可以滚动，按 Esc 关闭。不加阴影，背景用 `::backdrop { background: rgba(0,0,0,0.2) }`。
- `MoreMenu`：一个"更多"次按钮（`MoreHorizontal` 图标），点开是一个下拉面板，样式同 Dialog 的外框，菜单项是 `h-9 rounded-[10px] hover:bg-hover`。点外面或按 Esc 关闭。

- [ ] **Step 4: 检查**

Run: `npm test && npm run typecheck -w web && npm run lint -w web && npm run check:theme -w web -- components/studio lib/studio-kinds.ts components/deck-preview.tsx`

这一步还没有页面用到 `StudioShell`，截图放到 Task 7 做。

- [ ] **Step 5: Commit** `feat(studio): shared studio shell, kinds table and query mapping`

---

### Task 7: 汇报搬进创作区

**Files:**
- Modify: `apps/web/components/report-studio.tsx`、`apps/web/components/report-chat.tsx`（只保留消息列表；输入改用 `PanelComposer`）、`apps/web/components/report-data-panel.tsx`（作为面板内容，删掉自带的关闭按钮和外框）、`apps/web/components/report-menus.tsx`（版本和下载放进 `MoreMenu`）、`apps/web/components/share-dialog.tsx`（换成新主题）、`apps/web/app/(admin)/reports/[id]/page.tsx`（传入 `searchParams`）、`apps/web/app/globals.css`（删掉 `.bw` 规则）
- Delete: `apps/web/components/report-preview.tsx`

**Interfaces:**
- Consumes: Task 6 的 `StudioShell`、`Canvas`、`PanelComposer`、`MoreMenu`、`Dialog`、`STUDIO_KINDS.report`、`resolveStudioQuery`；Task 5 的 `takeFirstTurn`。
- Produces: `ReportStudio` 的 props 不变，多一个 `initialQuery: Record<string, string | undefined>`。

- [ ] **Step 1: 重写 `ReportStudio` 的界面部分**

`send`、主题、提交等状态逻辑保持不变。界面部分改成：
- `back`：`{ href: "/home", label: "工程" }`。
- `subtitle`：部门 · 时间段。
- `actions`：
  - `MoreMenu`，菜单项是版本、下载（`canDownload` 时才有）、换个风格、汇报信息、删除（`can(level, "manage")` 时才有，调用现有的 `deleteReport`）。
  - `ShareDialog`。
  - "提交"次按钮（已提交时显示"已提交"并且不可点）。
  - "开始汇报"主按钮。
- `pages`：`build.slideTitles`。
- `assets`：素材文件列表，每项是 `FileText` 图标加文件名，14px，单行省略。
- `panels`：
  - `ai`：`<ReportChat/>` 消息列表。
  - `data`：选中了某一页时，显示 `<ReportDataPanel/>`；没选中时，显示一行 `muted` 文字"选一页查看它用到的数字"。
- `composer`：`PanelComposer`。`selectedLabel` 是"正在改 第 N 页"，支持上传附件，`canEdit` 为假时不可用。

"换个风格"打开一个 `Dialog`，里面是现有的主题列表，原来在 `ReportChat` 顶部，搬到这里。"汇报信息"打开一个只读的 `Dialog`，显示标题、部门、时间段、负责人。

- [ ] **Step 2: 换掉黑白样式**

`report-chat`、`report-data-panel`、`report-menus`、`share-dialog` 里的 `border-black`、`bg-black`、`text-black`，按新主题换掉：
- 用户消息气泡：`bg-surface rounded-[18px] px-3 py-2`。
- AI 回复：纯文字。
- 表格：用 `border-line` 细线。
- "手动修改"的标记：600 字重加原值。

最后删掉 `globals.css` 的 `.bw` 规则。

- [ ] **Step 3: 检查**

Run: `npm test && npm run typecheck -w web && npm run lint -w web && npm run check:theme -w web -- components/report-*.tsx components/share-dialog.tsx "app/(admin)/reports"`

Run: `E2E_EMAIL=… E2E_PASSWORD=… CHROMIUM_PATH=… node scripts/e2e-report.mjs`。脚本里的选择器要按新界面更新：入口改为 `/home` 的输入框，文字改为"开始"，抽屉相关的改动也要跟上。
Expected: 通过，`firstSlideMs` 和之前在同一个量级（约 1.5 秒）。

截图用 1280×800 和 390×844：
- 汇报创作区
- 数据面板
- "更多"菜单
- 抽屉
- 只有查看权限的账号打开汇报（Review Focus 2）。可以用 `test2@gmail.com` 加分享设置造出这个场景。

- [ ] **Step 4: Commit** `feat(studio): reports open in the shared studio`

---

### Task 8: 方案搬进创作区

**Files:**
- Create: `apps/web/components/proposal-studio.tsx`
- Modify: `apps/web/app/(admin)/decks/[id]/page.tsx`，以及同目录下的 `publish-panel.tsx`、`analytics-panel.tsx`、`translations-panel.tsx`、`more-panels.tsx`、`theme-picker.tsx`（只改样式，并删掉各自的页面级外框）、`apps/web/components/client.tsx`（删掉 `DeckEditor`）

**Interfaces:**
- Consumes: Task 6 全部；`reportSlides(markdown): string[]` 和 `assembleMarkdown(current, slides, slideIndex): string`（`lib/reports/turn.ts`，用来替换一页）；`saveMarkdown`、`reviseSlideAction`（`decks/actions.ts`）。
- Produces:

```ts
<ProposalStudio
  deck={{ id, title, theme, lang, customerName, customerCountry, onlineVersion: number | null, latestVersion: number }}
  markdown={string} brand={{ primary?, secondary? }} canRevise={boolean}
  save={(md: string) => Promise<{ ok: boolean; version?: number; error?: string }>}
  revise={(md: string, slideIndex: number, instruction: string) => Promise<{ ok: boolean; markdown?: string; error?: string }>}
  query={Record<string, string | undefined>}
  slots={{ publish: ReactNode; analytics: ReactNode; languages: ReactNode; versions: ReactNode; theme: ReactNode; info: ReactNode; publishLabel: string }}
  styleWarning={string[] | null} generated={boolean}
/>
```

- [ ] **Step 1: 写 `ProposalStudio`**

- 状态：`md`、`saved`、`selected`、`panel`、`dialog`，后两个的初始值来自 `resolveStudioQuery`。
- `subtitle`：客户 · 语言 · "线上第 N 版"。线上版本落后时，再加"当前第 M 版"。
- `actions`：
  - `MoreMenu`：多语言、版本、换个风格、导出 PDF（链到 `/api/decks/<id>/pdf`）、方案信息。
  - "分享"次按钮：打开 publish 弹窗，并滚动到其中的分享部分。
  - "发布"主按钮：打开 publish 弹窗，按钮文字用 `slots.publishLabel`。
  - 有没保存的改动时，在"更多"左边显示"保存新版本"次按钮，并支持 ⌘S。
- 面板：
  - **AI**：本地消息列表。用户说一句话，就调用 `revise(md, selected + 1, text)`，`selected` 为空时用第 1 页。成功后更新 `md`，AI 回复"第 N 页已改好，确认后保存"；失败时显示错误。消息不存库，与原来一致。
  - **文字**：选中页的 Markdown，放在一个 `textarea` 里（14px、`font-mono` 不允许用，改用 Inter 加 `tabular-nums`）。修改时通过 `assembleMarkdown(md, [text], selected)` 合回整份。底部是原来那行语法提示，12px `muted`。
  - **客户看了什么**：`slots.analytics`。
- `composer`：AI 面板时显示 `PanelComposer`。`canRevise` 为假时，占位文字改成"未配置 AI"，并且不可用。
- 离开页面时，如果有没保存的改动，弹出 `beforeunload` 提示，与原来一致。
- `generated` 为真时，画布上方显示一条 `.note`："已根据知识库生成初稿。标着「待补充」的是知识库里没有的事实…"。`styleWarning` 有内容时，显示 `.note-warn`。

- [ ] **Step 2: 重写 `decks/[id]/page.tsx`**

页面只负责在服务端查数据，并把各个面板渲染好，作为 `slots` 传给 `ProposalStudio`。这些面板组件的 props 不变，`forbidden` 的提示也放进 `.note-warn`。各面板只改样式，按新主题替换旧的类名和变量。

- [ ] **Step 3: 删除 `DeckEditor`，确认没有其他地方引用它**

- [ ] **Step 4: 检查**

Run: `npm test && npm run typecheck -w web && npm run lint -w web && npm run check:theme -w web -- "app/(admin)/decks" components/proposal-studio.tsx components/client.tsx`

截图用 1280×800 和 390×844：
- 方案创作区
- 文字面板，改一页后保存
- 客户看了什么
- 各个弹窗

旧链接逐个打开，确认落到对应的位置（Review Focus 5）：`?tab=analytics`、`?tab=publish&published=1`、`?tab=versions&restored=1`、`?tab=settings`、`?pick=signal,vault`。

- [ ] **Step 5: Commit** `feat(studio): proposals open in the shared studio`

---

### Task 9: 其余后台页面换主题

**Files:**
- Modify: `apps/web/components/ui.tsx`、`apps/web/app/(admin)/dashboard/page.tsx`、`apps/web/app/(admin)/knowledge/page.tsx`、`apps/web/app/(admin)/settings/page.tsx`、`apps/web/app/(admin)/settings/departments/page.tsx`（以及同目录下的组件）、`apps/web/app/(admin)/decks/new/page.tsx`、`apps/web/app/(admin)/reports/new/page.tsx` 和 `new-report-form.tsx`、`apps/web/app/(auth)/login/page.tsx`、`apps/web/app/onboarding/page.tsx`

**Interfaces:**
- Consumes: Task 1 的类。
- Produces: `components/ui.tsx` 的组件签名不变，只改样式：
  - `PageHeader`：标题 24px 400，说明 14px `muted`，底部不再有分隔线，下边距 32px。
  - `Stat`：数字 24px 600，标签 14px，副标题 12px `muted`；去掉 `dark` 参数，并更新调用方。
  - `StatusPill`：用 `.pill`，"已发布"用 `bg-surface text-text`。
  - `Empty`：`bg-surface rounded-2xl`，标题 16px 600。
  - `Tabs`：样式同 `.lang` 开关。

- [ ] **Step 1: 改 `ui.tsx`，再逐页替换旧样式**

旧类名和变量一律换成新的：`card-dark` 换成 `card`，`h-serif` 和 `font-serif` 换成普通文字，`text-ash` 换成 `text-muted`，`border-line` 保持不变（`line` 现在已经是新的细线），`bg-linen` 换成 `bg-surface`。`.bw` 那几页的黑白样式也照新主题改。登录页和新手引导不放进外壳，用居中的单栏布局，宽 400px，按钮和输入框照新主题。

- [ ] **Step 2: 检查**

Run: `npm run check:theme -w web -- app components lib`
Expected: 输出为空。这也是整站的最终检查，落地页和 `app/p` 会自动跳过。

截图用 1280×800 和 390×844：看板、知识库、设置、部门与权限、登录、新手引导、`/decks/new`、`/reports/new`。

- [ ] **Step 3: Commit** `feat(ui): retheme dashboard, knowledge, settings, auth and onboarding`

---

### Task 10: 收尾验证

**Files:**
- Modify: `apps/web/lib/i18n/dict`（补齐英文）、`docs/superpowers/specs/2026-11-21-workspace-shell-design.md`（只在 §8 记录实施中做的决定）

- [ ] **Step 1: 英文文案补齐**

切到 EN，逐页看有没有漏翻的中文：工程列表、创作区两种、所有弹窗、看板、设置。漏了就补进英文词典。

- [ ] **Step 2: 全量检查**

Run: `npm test && npm run typecheck -w web && npm run lint -w web && npm run check:theme -w web -- app components lib && npm run lint:themes && npm run verify:themes`

Run（先看 `free -m`，再套 `systemd-run`）：`rm -rf apps/web/.next && npm run build -w web`
Expected: 全部通过。构建产物里没有对 `fonts.googleapis.com` 的运行时请求，可以用 `grep -r fonts.googleapis apps/web/.next/static` 确认，结果应为空。

- [ ] **Step 3: 端到端和截图**

Run: `node scripts/e2e-report.mjs`（用 Task 7 更新过的版本）。

把落地页和 `/p/<slug>` 各截一张，和 Task 1 改动之前的截图对比，外观应该一致。

- [ ] **Step 4: Commit and open PR**

PR 的 base 是 `feat/report-studio`，叠在 PR #4 上。PR 描述的 `## Why` 一节，以用户的目标开头："登录后先选工程，再进一个像 Figma 那样整体简洁、工具收在边上的创作区；整个后台换成新主题"。
