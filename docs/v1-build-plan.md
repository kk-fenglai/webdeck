# WebDeck v1 构建方案 — 技术设计与分期

_版本 0.4 · 2026-11-01 · 状态：M1、M3 已实现并通过端到端验证（AI 部分在 mock 模式下验证，真实模型待配置密钥后验收），待部署_

对应文档：[PRD](PRD.md) · [商业模式](business-model.md) · [市场研究](research.md)
视觉参考：`design-vault` 模板（Cellis 页面），本文第 3 节有拆解。
阅读页视觉样稿：[`examples/proposal-demo.html`](../examples/proposal-demo.html)（静态，用浏览器直接打开）。

---

## 0. 一页总览

| 项 | 决定 |
| --- | --- |
| 产品形态 | 一个 Web 后台（业务员 / 老板用，中文）+ 一个买家阅读端（多语言，短链打开）+ 现有开源 CLI / 运行时 |
| 代码组织 | 单仓 npm workspaces：`apps/web`（Next.js）、`packages/runtime`（现 `runtime/`）、`packages/deck`（方案数据模型 + 渲染器）、`cli/`，迁移在 `apps/web/drizzle/` |
| 技术栈 | Next.js 16 App Router + TypeScript + Tailwind v4；Neon Postgres（含 pgvector）+ Drizzle ORM；Auth.js 邮件登录；文件走 S3 兼容存储（R2 或 Neon Object Storage）；Vercel；Claude 生成 + DeepSeek 翻译；Resend / 企微 / 钉钉 / 微信服务号提醒 |
| 方案的内部表示 | `DeckDoc` JSON（章节 → 区块 → 字段，每个字段带来源和多语言），渲染成 WebDeck HTML。JSON 同时是 P2 的结构化数据层 |
| 第一刀 | M1「发布 + 追踪 + 提醒 + PDF + 最小账号」，方案内容先用 Markdown / 导入 HTML。不先做 AI |
| 视觉 | 以 design-vault 模板为基准做一套 `vault` 主题：Newsreader 衬线标题 + Be Vietnam Pro 正文 + DM Mono 标签；白底黑字加深色 hero；品牌色由公司设置覆盖 |

---

## 1. 系统架构

```
业务员浏览器 ──┐                                   ┌── 买家手机 / 邮件客户端
               │                                   │
          apps/web (Next.js, Vercel)                │  短链 go.webdeck.xx/p/{slug}
   ┌───────────┴────────────┐                       │  (Edge 缓存的单文件 HTML)
   │ 后台 UI  │ API Routes  │◀──────────────────────┘
   │ 知识库   │ /api/decks  │        ▲  /api/t  追踪事件 (sendBeacon, Edge)
   │ 生成器   │ /api/publish│        │
   │ 看板     │ /api/t      │        │
   └─────┬────┴──────┬──────┘        │
         │           │               │
   Neon Postgres (+pgvector) ◀──────┘   首次打开 → jobs(notify) → Vercel Cron / after() 发送
   Drizzle ORM · Auth.js(邮件登录) · S3 兼容存储(R2 / Neon Object Storage，M3 起用)
         │
   外部：Claude API · DeepSeek API · Resend · 企微 / 钉钉机器人 · 微信服务号 · Chromium(PDF)
```

关键原则（来自 PRD 第 7 节和第 9 节）：

1. **阅读端是单文件 HTML**。发布时把 `DeckDoc` 渲染成一个自包含 HTML 存进 `deck_versions.html`（M1 直接存数据库，单份约 50 KB；M3 大文件再上对象存储），短链路由只做查表 + 透传，Edge 缓存 60 秒。方案 HTML 可以直接下载，不依赖平台存活。
2. **追踪是运行时事件的订阅者**。运行时只抛 `webdeck:slidechange` 等事件，追踪脚本单独注入、可关闭。
3. **先能发链接、收提醒、收钱，再让 AI 写内容**。M1 不碰模型。

## 2. 仓库结构（目标）

```
webdeck/
├─ apps/web/                 Next.js 后台 + 阅读端路由 + API
│  ├─ app/(admin)/…          登录后的后台：仪表盘、方案、知识库、设置
│  ├─ app/p/[slug]/          买家阅读端（短链落地）
│  ├─ app/api/…              publish / t(追踪) / export / webhooks
│  └─ lib/                   db(Drizzle + Neon)、auth(Auth.js)、队列、provider 封装
├─ packages/runtime/         现在的 runtime/（放映 / 文章模式）+ 新增 vault 主题、i18n 切换、追踪订阅者
├─ packages/deck/            DeckDoc 类型 + zod schema + HTML 渲染器 + 组件库（cover / stats / products / pricing / certs / timeline / contact）
├─ cli/                      webdeck build（不变）；新增 webdeck publish（调用后台 API）
├─ apps/web/drizzle/         Drizzle 迁移（SQL），`drizzle.config.ts` 指向 Neon
├─ examples/                 示例 deck 与视觉样稿
└─ docs/
```

`runtime/` 和 `cli/` 保留在根目录作为开源核心，先用符号链接或 workspace 引用，避免破坏 README 里的快速开始。

## 3. 视觉系统：从 design-vault 模板到 `vault` 主题

模板拆解（Cellis 页面）：

| 元素 | 模板做法 | 用在 WebDeck 哪里 |
| --- | --- | --- |
| 字体 | Newsreader（衬线，大标题 / 数字）、Be Vietnam Pro（正文）、DM Mono（小写转大写的标签和按钮）、Noto Sans SC 兜底 | 阅读端全部；后台用 Be Vietnam Pro + Noto Sans SC，标签用 DM Mono |
| 色彩 | 白底 `#fff`，黑字按透明度分层（`black/80` 标题、`black/70` 正文、`black/10` 分割线）；深色区块用 `wine #560319` 打底 + WebGL 流体渐变 | 阅读端：白底为主，封面和联系页用深色区块。品牌主色替换 `wine`，流体渐变按品牌色生成双色；弱网 / 低端机退化为纯色 |
| 导航 | 右上角玻璃药丸（`glass-panel`：半透明黑 + 10px 模糊 + 内阴影），语言切换是药丸里的两个小按钮 | 阅读端顶部：章节跳转 + 语言切换 + 「索取报价」主按钮；手机收成汉堡 |
| 固定角落卡片 | 左下 / 右下 "Book a demo" 带缩略图的小卡片 | 阅读端的 WhatsApp 一键聊天卡片（带业务员头像） |
| 数字 | 翻牌式 odometer，衬线 60px | 公司简介页的关键数字（成立年份、出口国家数、年产能） |
| 卡片 | 01 / 02 / 03 编号 + 大图 + 标题 + 一句话 | 产品方案页的产品卡片、认证与案例页 |
| 动效 | IntersectionObserver 触发 `reveal-slide / fade / wipe`，尊重 `prefers-reduced-motion` | 文章模式滚动时逐块出现；放映模式关闭 |
| 跑马灯 | 客户 logo 双份拼接 `-50%` 循环 | 「为什么选我们」页的客户 / 认证 logo |
| i18n | 以英文文本节点为 key 的字典，整页切换并改 `html[lang]` | 阅读端沿用同一机制，但字典由 `DeckDoc.i18n` 生成，支持 RTL 时切 `dir="rtl"` |
| 表单 | 下划线式输入框 + 深色区块 | 「索取正式报价」表单、留邮箱门禁 |

**和 PRD 的约束对齐**：
- 首屏 3G 3 秒：字体用 `font-display: swap` 并只加载两个字重；WebGL 渐变在 `saveData` 或低端设备上不启动，退化为静态渐变；图片 `loading="lazy"` + 由 Storage 出 WebP。
- 手机文章模式默认：模板本身就是滚动页，章节即「页」。电脑按 `M` 切放映。
- 阿拉伯语 RTL：所有间距用逻辑属性（`margin-inline-start`），字体加 Noto Sans Arabic。

视觉样稿见 `examples/proposal-demo.html`，是一份虚构的「K 系列橱柜方案 · 德国客户」在 `vault` 主题下的阅读端效果，含语言切换、WhatsApp 卡片、报价表、认证卡、交期时间线、索取报价表单和隐私说明。

## 4. 数据模型（Neon Postgres，Drizzle 管理迁移）

```
orgs                 公司空间：name, slug, brand(jsonb: logo, colors, fonts), locked_sections[], settings(jsonb)
members              org_id, user_id, role(admin|rep), notify(jsonb: email, wecom, dingtalk, wechat_openid)
knowledge_files      org_id, kind(pdf|xlsx|csv|pptx|url|image), storage_path, pages, status, uploaded_by
product_cards        org_id, file_id, model, name, specs(jsonb), price_range, moq, certs[], lead_time,
                     images[], sources(jsonb: [{file_id,page,quote}]), approved bool, embedding vector(384)
glossary             org_id, term, translations(jsonb)
customers            org_id, company, country, lang, contact(jsonb)
decks                org_id, customer_id, title, status(draft|published|revoked), doc(jsonb DeckDoc),
                     primary_lang, langs[], template, owner_id
deck_versions        deck_id, version, doc(jsonb), html_path, note, created_by      ← 回退用
publications         deck_id, slug(7位), domain, password_hash, expires_at, require_email, current_version,
                     revoked_at
visitors             publication_id, fingerprint, first_seen, last_seen, email, country, city, device, ua
sessions             visitor_id, publication_id, started_at, ended_at, source(whatsapp|email|direct), lang
events               session_id, type(open|slide_enter|slide_leave|scroll|click|download|form), slide_index,
                     dwell_ms, payload(jsonb), ts            ← 分区表，按月
notifications        org_id, member_id, channel, template, payload, status, sent_at, error
jobs                 type(embed|translate|generate|export_pdf|notify), payload, status, attempts, run_after
```

要点：
- `events` 只追加，`sessions` 聚合在写入时用触发器维护「每页停留」，看板直接读聚合。
- 发布者自己的访问：登录态 cookie 带 `wd_owner=1`，追踪脚本检测后不上报（PRD 5.6）。
- 多租户隔离在应用层：所有查询经过 `withOrg(orgId)` 封装，不依赖数据库厂商的 RLS，换托管商只改连接串。
- 数据库托管用 Neon 免费档：每项目 1 GB 存储、每月 100 CU 小时算力、5 分钟无访问自动休眠（冷启动几百毫秒，对后台可接受；阅读端有 Edge 缓存不受影响）。超出后转 Launch 按量计费，无月费底价。

## 5. 核心数据结构：`DeckDoc`

```ts
type DeckDoc = {
  meta: { title: string; primaryLang: Lang; langs: Lang[]; template: "proposal-v1"; theme: "vault" };
  brand: { logo?: string; primary: string; secondary?: string; companyName: string };
  sections: Section[];                       // 顺序即页序，可增删
  i18n: Record<Lang, Record<string, string>>; // key = 文本节点的 id，缺失则回退主语言
  glossaryLock: string[];                    // 不翻译的专有名词
};
type Section =
  | { type: "cover";    title: Text; subtitle: Text; customer: string; hero?: Image }
  | { type: "company";  headline: Text; stats: { value: string; label: Text }[]; body: Text }
  | { type: "why";      points: { title: Text; body: Text }[]; logos?: string[] }
  | { type: "products"; items: ProductRef[] }                    // 从 product_cards 引用，字段带 source
  | { type: "pricing";  incoterm: "FOB"|"CIF"|"EXW"; currency: string; rows: PriceRow[]; notes: Text }
  | { type: "certs";    items: { name: string; image?: string; source?: Source }[]; cases: Case[] }
  | { type: "timeline"; steps: { title: Text; days: number }[]; leadTime: Text }
  | { type: "contact";  rep: Rep; actions: ("whatsapp"|"quote_form"|"book_call"|"pdf")[] };
type Text = { id: string; value: string; source?: Source; placeholder?: boolean }; // placeholder = 「待补充」
type Source = { fileId: string; page?: number; quote?: string };
```

- 「agent 只能使用知识库中的事实」落在这里：生成器只能填 `Text.value` 并必须给 `source`，没有来源就 `placeholder: true`，渲染时高亮为「待补充」。
- 「改一处价格所有链接同步」：价格来自 `product_cards`，`pricing.rows` 存引用；重新发布时渲染器取最新值；阅读端每 60 秒查一次 `current_version`。
- 「术语表一致」：翻译前把 `glossaryLock` 里的词替换成占位符，译后还原。

渲染器 `packages/deck/render.ts`：`DeckDoc → HTML`，每个 section 一个 `<section class="slide">`，文本节点带 `data-i18n="id"`，输出和现在 CLI 的产物同构，所以运行时通用。

## 6. 功能模块 → PRD 对照与实现要点

| PRD | 模块 | 实现要点 |
| --- | --- | --- |
| 5.5 发布与分享 | `publish` | 发布 = 渲染 HTML → 上传 Storage → 写 `publications` → 回短链和二维码（服务端生成 SVG）。OG 标签用封面图，WhatsApp / 邮件预览卡自动有。密码 / 有效期 / 留邮箱在短链路由校验。 |
| 5.6 追踪与提醒 | `track` + `notify` | 运行时事件 → `navigator.sendBeacon('/api/t')`，Edge 路由批量写 `events`；地理位置取 Vercel 请求头；设备指纹 = hash(UA + 屏幕 + 语言 + 时区) 存 localStorage。`sessions` 首次 open 触发 Database Webhook → `notify` 路由按成员渠道发送。M1 先邮件 + 企微机器人，M4 加微信服务号和钉钉。 |
| 5.7 方案内动作 | `actions` 组件 | WhatsApp 深链 `wa.me/{phone}?text=` 预填客户公司 + 方案名；索取报价表单 POST 到 `/api/p/{slug}/form` 写 `events(type=form)` 并走提醒；预约通话跳日历链接。 |
| 5.8 导出 | `export` | Vercel Function 内跑 `@sparticuz/chromium` + Playwright，打印路径复用运行时的 `@media print`（一页一张，文字可选、链接可点）。20 页目标 30 秒内；超时降级到队列 + 邮件送达。 |
| 5.9 账号与团队 | `auth` + `dashboard` | Auth.js 邮箱魔法链接登录（Resend 发信，本地开发打印到控制台）；首个用户建 org 成为管理员，邀请链接加业务员。管理员锁定章节写入 `orgs.locked_sections`，编辑器对业务员只读。看板是 `sessions` 按 `owner_id` 的周聚合视图。 |
| 5.1 知识库导入 | `kb` | 上传到 Storage → `jobs(embed)`。PDF 用 `pdf-parse` 拆页，Excel 用 `xlsx`，PPTX 走 `jszip` 取文本，网址用 fetch + readability。抽取产品卡片用 Claude 结构化输出（工具调用返回 `product_cards[]`，每个字段强制 `source.page`）。Embedding 用 Voyage `voyage-3-lite` 或 Jina，按 token 计费，知识库量级下每月几美元。 |
| 5.2 方案生成 | `generate` | 两步：① 检索：按客户 / 需求句子在 `product_cards`（仅 `approved`）做向量 + 关键词混合检索；② 生成：Claude 以工具调用方式产出 `DeckDoc`，提示词只注入检索到的卡片，schema 用 zod 校验，缺来源字段自动置 `placeholder`。版式由组件库约束，模型只填内容。生成后自动截图 5 次检查溢出（Playwright）。 |
| 5.3 多语言 | `translate` | 主语言由 Claude 生成；追加语言用 DeepSeek 批量翻译 `i18n` 字典（按 section 分批）。术语表替换占位。阅读端按 `navigator.language` 选，顶部药丸切换，`ar` 切 RTL。 |
| 5.4 审阅与编辑 | `editor` | 逐页预览 = 阅读端 iframe + 可编辑态：点击文本节点 `contenteditable`，改动写回 `DeckDoc` 对应 `Text.id`，其他语言标「需要同步翻译」。选中一页对 agent 说一句话 = 把该 section JSON + 指令发给 Claude 返回新 section。每次保存写 `deck_versions`，回退是两次点击。 |

## 7. 外部服务与成本控制

| 用途 | 选择 | 备注 |
| --- | --- | --- |
| 托管 | Vercel Hobby → Pro | Hobby 免费档够开发和首批伙伴；商用后升 Pro（$20/月/人）|
| 结构与文案 | Claude（`claude-sonnet-5-5` 默认，`claude-opus-5-5` 用于抽取产品卡片） | 用工具调用拿结构化输出，避免 JSON 解析失败 |
| 翻译 | DeepSeek | 每千字成本约为 Claude 的十分之一；术语锁定后质量可接受，抽检见开放问题 |
| 数据库 | Neon 免费档 → Launch | 免费档够 M1 和前 3 家伙伴；Launch 算力每 CU 小时 $0.106、存储每 GB 月 $0.35 |
| 向量 | Neon 自带 pgvector + Voyage / Jina embedding | 中英文效果好，知识库量级下成本可忽略 |
| 邮件 | Resend | 海外送达稳定，模板简单 |
| 企微 / 钉钉 | 群机器人 webhook | 成员在设置里粘贴 webhook 即可，不需要应用审核 |
| 微信 | 服务号模板消息 | 需要认证主体，见 PRD 开放问题；M4 再接 |
| PDF | `@sparticuz/chromium` on Vercel | 冷启动约 3 秒，可接受 |
| 短链域名 | 待定（见开放问题） | 主要读者在海外，先用海外域名 + Vercel Edge，不备案 |

## 8. 分期与本次开工范围

对照 PRD 第 9 节，细化到可验收的交付物：

### M1 发布与追踪（3 周）— **已实现（2026-11-01）**

实现落点：`apps/web`（页面与 API）、`packages/deck`（构建器 + 追踪脚本）、`runtime/`（vault 主题、手机文章模式、滚动追踪、打印修正）。本地端到端已验证：登录 → 建方案 → 发布 → 手机打开 → 事件入库 → 首次打开与按钮点击提醒 → 密码门禁 → PDF。尚未做：Service Worker 离线缓存（放到 M4 一起做），微信服务号提醒（M4）。

交付：
1. 仓库改造成 workspaces；`apps/web` 骨架、Tailwind、`vault` 设计令牌、Drizzle schema 与首批迁移（Neon）。
2. 登录（邮箱魔法链接）、创建公司空间、邀请成员、角色。
3. 新建方案：粘贴 Markdown（沿用 CLI 语法）或上传已有 WebDeck HTML；用 `DeckDoc` 的最小子集保存。
4. 发布：短链 + 二维码 + OG 预览 + 密码 / 有效期 / 留邮箱门禁；修改后重新发布，阅读端 60 秒内拿到新版本。
5. 阅读端：`vault` 主题运行时（含语言切换骨架、WhatsApp 卡片、动作按钮）、离线缓存（Service Worker 缓存已打开过的方案）。
6. 追踪：open / 每页进入离开 / 滚动 / 点击 / 下载；方案详情页：时间线 + 每页停留柱状图 + 访问者列表；发布者访问不计入。
7. 提醒：邮件 + 企微机器人，首次打开 60 秒内；重复打开按设置合并。
8. PDF 导出。
9. 管理员看板：本周发出 / 打开 / 未打开，按业务员分列。

验收直接用 PRD 5.5 / 5.6 / 5.8 / 5.9 的勾选项。

### M2 第一家设计伙伴上线（2 周，与 M1 并行沟通）
- 用他们的真实资料手工整理成 `product_cards`（先用后台表单录入，不走 AI 抽取）。
- 发出前 10 份方案，开始收费（Stripe 或微信支付链接，先手工开票也可以）。

### M3 方案生成（4 周）— **已实现（2026-11-01）**

落点：`apps/web/lib/ai/`（Claude 结构化输出：产品卡片抽取、方案生成、按页改写、翻译）、`lib/extract/`（PDF / Excel / CSV / PPT / Word / 网页转每页文本）、`lib/storage.ts`（S3 兼容或数据库存储）、`/knowledge` 页面、`/decks/new` 的 AI 生成、编辑器的「对 agent 说」、方案页「多语言」标签、阅读端语言切换与 RTL。

实现与 PRD 的对应：
- 5.1：Excel / CSV 按表头确定性解析，不花 token；PDF / PPT / Word / 网页由 Claude 抽取，schema 强制每个值带页码和原文片段；未审核卡片默认不被引用；来源标签可点开源文件对应页。
- 5.2：生成输出固定八段结构的 JSON，再确定性渲染成 Markdown 进编辑器；提示词只注入检索到的已审核卡片；缺失事实写成 `[[待补充: …]]`。检索目前是关键词打分（知识库 ≤ 40 张卡片时全量注入），pgvector 留到卡片量上来再加。
- 5.3：翻译前把数字、单位、链接、来源标签、占位符和术语表词条锁成占位符；DeepSeek 可选；主语言改动后翻译标记过期并可一键同步；阅读端按 `?lang` → cookie → Accept-Language 选择，顶部药丸切换，阿拉伯语 `dir="rtl"`。
- 5.4：逐页预览 + Markdown 直接改 + 选中一页对 agent 说一句话（只允许用该页和已审核卡片里的事实）；每次保存是一个版本，可回退。还没做的是「点击文字直接改」的所见即所得层，M4 视反馈决定。

验收口径里仍待真实模型验证的两项：30 页 PDF 五分钟内 80% 字段正确、同一需求生成 5 次结构一致不溢出。

### M4 团队与动作（2 周）
- 5.7 表单与预约、微信服务号提醒、钉钉、锁定模板的完整 UI。

### M5 P1 挑选（滚动）
- 根据 3 家伙伴反馈从 P1 里挑 2–3 项。架构上已为 Webhook（`events` 表 + 触发器）、PPTX 导出（`DeckDoc` 到 pptxgenjs）、自定义域名（`publications.domain`）留了位置。

## 9. 需要你拍板的事

| 问题 | 我的默认 | 影响 |
| --- | --- | --- |
| 短链域名 | 先用 Vercel 分配域名开发，上线前你注册一个短的海外域名（例如 `wdk.to` 类） | 不阻塞 M1 开发 |
| 数据库与托管 | **已定**：Vercel + Neon 免费额度，Drizzle ORM，应用层多租户隔离 | 随时可迁到阿里云 RDS 或自建 Postgres |
| 登录方式 | 邮箱魔法链接；微信扫码登录放到 M4 | 国内业务员可能更习惯手机号，短信要接阿里云，先不做 |
| 阅读端默认章节骨架 | PRD 5.2 的八段（封面 → 公司 → 为什么选我们 → 产品 → 报价 → 认证案例 → 交期流程 → 联系） | PRD 标为阻塞项，取决于第一家设计伙伴；M1 不依赖它 |
| 品牌色策略 | 模板的 `wine` 深色 hero 换成公司主色，流体渐变由主色和次色算出来 | 只影响视觉 |
| 后台语言 | 中文优先，英文 P1 | 设计伙伴是中国外贸公司 |
| 付费 | M2 手工收款，不在 M1 做计费系统 | 符合「先收钱再做系统」 |

以上任一项你有不同意见直接改默认值即可，不影响开工顺序。

## 10. 风险与对策

- **Vercel 国内访问慢**：后台用户在国内。对策：后台静态资源走 Vercel，必要时加国内 CDN；阅读端读者在海外，不受影响。
- **微信内置浏览器兼容**：`backdrop-filter` 和 Service Worker 在部分安卓微信里不可用。对策：玻璃面板退化为半透明实色；离线缓存失败静默。
- **追踪准确性（每页停留误差 ≤ 2 秒）**：页面切后台时 `visibilitychange` 结算停留，关闭时 `pagehide` + `sendBeacon`。
- **模型编造参数**：schema 强制 `source`，无来源即 `placeholder`；生成结果再过一遍「每个数字必须在检索卡片里出现」的校验。
- **一个人业余时间**：每个 M 里的条目都能独立上线，不做半成品的大合并。
