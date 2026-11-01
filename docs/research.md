# 市场研究：PPT 会被 HTML 取代吗？

_2026-11-01 · 基于公开资料的桌面研究，供 WebDeck 定位参考_

## 一、结论

1. **"文件格式"层面：PPTX 不会消失，但正在从"源文件"退化为"导出格式"。** 就像 PDF 一样：仍然到处都是，但没人在 PDF 里写东西。
2. **"生产"层面：已经发生了。** 今天几乎所有 AI 生成幻灯片的产品，内部都在先写 HTML，再按需转成 PPTX——包括 Anthropic 自己的 pptx skill、Genspark、Kimi、Manus、智谱。HTML 已经是 AI 做演示的中间表示。
3. **"消费"层面：正在分裂。** 异步分享（发给别人看）→ 链接 + 网页；现场会议 / 企业合规 / 甲方要文件 → 仍然是 PPTX / PDF。
4. **"能不能做一个网站让 AI 直接生成 HTML 汇报"：能，而且已经有人做成了 21 亿美金的公司（Gamma）。** 所以问题不是"能不能"，而是"一个独立开发者做什么才有差异"。

## 二、证据

### 1. 领头羊 Gamma 证明了"网页原生演示"是一门大生意

- 2025 年 11 月：ARR 超过 1 亿美元、盈利、约 50 人团队，a16z 领投 B 轮，估值 21 亿美元。
- 2026 年 10 月 Gamma 5 发布时用户超过 1 亿，每天生成超过 100 万份内容。
- 产品形态：可滚动的"卡片"而不是 16:9 幻灯片，天然适配手机；一个持久链接，改了立即生效；内置浏览统计（谁打开、每页停留、看到哪）。
- 弱点：PPTX 导出经常需要手动修版式（卡片结构 ≠ 幻灯片结构）；内容锁在平台里；需要联网。

### 2. 反面教材 Tome：有用户没生意

- 2,500 万用户、融资 8,100 万美元、估值约 3 亿，2025 年 4 月 30 日关停演示产品，团队转去做 AI 销售 CRM（Lightfield）。
- 创始人的结论：横向的消费级幻灯片工具做不成生意。
- 用户教训：网页版 deck 没有导出就等于没有；平台一转向，所有东西都没了。**开放格式 + 本地文件是真实的卖点。**

### 3. 巨头都把 AI 做进了原有工具

- Microsoft：PowerPoint 里的 Agent Mode（后改名 Edit with Copilot）2026 年 3 月 GA，可以基于用户的文件、会议、邮件生成演示；没有 Copilot 许可的 Copilot Chat 用户也能用；2026 年 5 月起从 PowerPoint 首页直接用 Copilot 新建。
- Google：Gemini 在 Slides 里可以从 Docs / Sheets / Gmail 生成；NotebookLM 的 Slide Deck 功能 2026 年 2 月加了原生 PPTX 导出，但每页本质上是一张图片。
- 含义：**"用 AI 生成一份 PPT"本身正在变成免费功能**，不是可以收费的差异点。

### 4. AI Agent 一代：HTML 成了默认输出

- Genspark Slides 后台生成 HTML 再转成幻灯片；Kimi 和 Manus 采用 HTML 方案保证版式稳定；智谱直接生成 HTML 代码并支持在线播放。
- Anthropic 官方 pptx skill 的做法是 html2pptx：先在 HTML 里设计，再转 PowerPoint。
- Claude Code / Codex 的"HTML PPT skill"生态在 2026 年爆发：guizang-ppt-skill 约 2 万 star，html-ppt-skill 6.4k，open-slide 5.5k，还有几十个细分风格的 skill（麦肯锡风、华为风、金蝶风……）。
- 这些 skill 的共同点：输出一个单文件 HTML。**共同缺口：没有统一的运行时、没有分享和统计、非开发者没法改、要 PPTX 还得再装一个转换 skill。**

### 5. 开发者框架：成熟但没有破圈

- reveal.js 约 72k star，15 年历史，是最大的 HTML 演示框架；Slidev、Marp 各有拥趸。
- 但它们都是"给开发者写的"：要会 HTML/Markdown，没有可视化编辑，没有可编辑 PPTX 导出。十几年没有走出开发者圈子，说明**光有格式不够，缺的是 AI 生成 + 非开发者可用 + 分发**。

### 6. 中国市场：规模大、模板化、PPTX 导向

- 百度文库 AI PPT 月访问 3,400 万，中国第一；AiPPT.com 上线 4 个月月活破百万；WPS、Kimi、讯飞等都在做。
- 主流形态仍是"选模板 → 填内容 → 下载 PPTX"，面向交作业、交汇报的刚需，价格战激烈。

### 7. 市场规模参考

- 演示软件整体市场 2026 年约 86 亿美元；AI 演示生成细分市场 2025 年约 19 亿美元，预计 2029 年 48 亿（不同机构口径差异大，仅作量级参考）。

## 三、对 WebDeck 的启示

### 不要做的事
- 不要再做一个"输入主题 → 出一份 PPT"的通用生成器。Gamma、Copilot、Gemini、百度文库都免费或接近免费地做了。
- 不要把内容锁在平台里。Tome 的死法就是这个。

### 可以赢的三个缺口

1. **做 Agent 生态的"标准运行时 + 发布层"，而不是另一个生成器。**
   现在几十个 HTML PPT skill 各自输出各自的 HTML，没有标准。WebDeck 可以成为它们共同的目标格式：一个 `<section class="slide">` 约定 + 一个零依赖运行时（放映 / 文章模式 / 备注 / 打印 / 事件）+ `webdeck publish` 一键发布成链接并带统计。类比：这些 skill 是 Next.js，WebDeck 是 Vercel。
   - 切入方式：把 WebDeck 本身做成一个 Claude Code skill / MCP，让 Claude Code 用户一句话生成 → 发布 → 拿到链接。
   - 护城河：格式开放（MIT）、本地文件优先、随时能导出 PPTX/PDF，不怕"平台关停"。

2. **垂直场景：售前 / 销售方案的"汇报即链接"。**
   Davin 本人就是售前，最清楚：方案是发给客户看的，想知道客户看没看、看了哪页；客户最后又经常要 PPTX。这正好对应 WebDeck 的三件事：AI 生成、链接 + 统计、PPTX 导出兜底。先在 Sunmi 的真实客户方案上用起来，拿到第一手反馈。

3. **"汇报"而不只是"演示"。**
   周报、项目复盘、数据分析结果，这类东西本来就不该是 16:9 的幻灯片，而是一个可滚动、带实时图表、能在手机上看的网页。WebDeck 的"文章模式"可以成为主形态，"放映模式"只是需要投影时的切换。这是 PPT 真正会被 HTML 取代的那一块。

### 必须解决的硬问题
- **版式稳定性**：AI 生成 HTML 的最大问题是版式不可控、溢出、风格不统一。解法是格式层限制可用版式和组件，模型只填内容（Gamma 也是这么做的）。
- **非开发者的修改体验**：不能每改一个字都回到 Markdown。至少要有"点一下改文字"的轻量编辑。
- **PPTX 导出质量**：这是客户要文件时的最后一公里。可以复用 html2pptx 一类的开源路线，但要做到"原生可编辑对象"而不是截图。
- **商业化**：Gamma 的答案是个人付费（每月 8 美元起）+ 团队；Tome 的教训是免费用户再多也没用。WebDeck 的收费点应该是发布托管、统计、访问控制、团队模板，而不是生成本身。

## 四、一句话

PPT 不会被"取代"，它会被"降级"：从大家写东西的地方，变成偶尔导出的文件格式。做这件事的窗口在"AI Agent 直接产出网页汇报"这条线上，而这条线上现在有生成能力、没有标准和分发——这就是 WebDeck 的位置。

## 来源

- TechCrunch / BusinessWire / AI Magazine：Gamma 融资、ARR、用户数（2025-11 至 2026-10）
- ChatSlide、Deckary 等：Tome 关停经过（2025-04）
- Microsoft 365 Roadmap：PowerPoint Agent Mode / Edit with Copilot（2026-02 至 2026-05）
- Codia、Alai：NotebookLM Slide Deck 与 PPTX 导出（2026-02）
- ACL Findings 2026 论文、SlideSpeak、besthub：Kimi / Manus / Genspark / 智谱的 HTML 方案
- GitHub（op7418/guizang-ppt-skill、ToseaAI/awesome-html-slide-skills、anthropics/skills）：HTML PPT skill 生态
- opendesigner.io、pkgpulse：reveal.js / Slidev / Marp 对比
- 36Kr、Moonfox Data（极光）：中国 AI PPT 市场
- Coherent Market Insights、Research and Markets：市场规模
