# Allpage

> **PPT 的下一个形态是网页。** 一个 AI 原生、单文件、可分享、可追踪的 HTML 演示格式与工具链。

```
deck.md  ──webdeck build──▶  deck.html（单文件，零依赖，双击即可放映）
```

## 为什么

PowerPoint 诞生于"投影仪 + U 盘"的时代。今天演示文稿的真实使用场景已经变了：

| 过去 | 现在 |
| --- | --- |
| 会议室投影 | 发一个链接，对方在手机/电脑上自己看 |
| 人一页页手工排版 | AI 生成初稿，人来改 |
| 静态图表截图 | 实时数据、可交互的图表和 Demo |
| 发出去就不知道了 | 想知道谁看了、看到第几页、在哪页停留最久 |
| `.pptx` 只能用 Office 打开 | 浏览器就是播放器 |

HTML 天然满足这些：任何设备都能打开、能放交互内容、能被 AI 精确读写（它就是文本）、能托管成链接、能埋点。缺的只是一个**约定好的格式**和一套**顺手的工具链**。Allpage 就是做这件事的。

## 核心理念

1. **单文件即演示**：输出一个自包含的 `.html`，CSS/JS 全部内联，离线可用，邮件附件可发。
2. **打开就是网页**：链接在电脑和手机上默认都是一个可以一路下拉的网页，每页是其中一段，带进场动画、章节导航和进度条。要上台讲时按"放映"切到 16:9 翻页。
3. **AI 可编辑**：源文件是 Markdown，产物是语义化 HTML（每页一个 `<section class="slide">`），大模型可以按页精确修改，而不是重画整份文档。
4. **兼容旧世界**：打印 / 导出 PDF 时一页一张 16:9；后续支持 PPTX ⇄ Allpage 互转。
5. **可观测**：运行时会抛出 `webdeck:slidechange` 事件，接上任意埋点就能知道每页停留时长。

## 快速开始

```bash
npm install
node cli/webdeck.mjs build examples/intro.md -o examples/intro.html
open examples/intro.html
```

### Markdown 写法

```markdown
---
title: 我的演示
theme: dark
---

<!-- .class: cover -->
# 标题页
副标题

---

## 第二页

<!-- steps -->
- 这一条先出现
- 按 → 再出现这一条

???
这里是演讲者备注，放映时不显示。
```

- `---` 分页（文件开头的 `---` 块是 frontmatter）
- `<!-- .class: xxx -->` 给当前页加样式类（内置 `cover`、`center`、`split`）
- `<!-- steps -->` 让本页列表逐条出现
- `???` 之后是演讲者备注

### 放映快捷键

| 键 | 作用 |
| --- | --- |
| `→` `空格` `PageDown` | 下一步 / 下一页 |
| `←` `PageUp` | 上一步 / 上一页 |
| `Home` / `End` | 首页 / 末页 |
| `M` | 网页 ⇄ 放映 |
| `F` | 全屏 |
| `N` | 显示 / 隐藏演讲者备注（放映时） |

URL 会同步当前页（`#/3`），可以直接分享"第 3 页"的链接。

## 项目结构

```
runtime/        webdeck.css + webdeck.js — 放映 / 文章双模式运行时（零依赖，vault 主题）
cli/            webdeck.mjs — Markdown → 单文件 HTML
packages/deck/  @webdeck/deck — 浏览器可用的 Markdown 构建器 + 买家端追踪脚本（运行时打包为字符串）
apps/web/       Allpage 后台 + 阅读端 + API（Next.js 16 · Neon Postgres · Drizzle · Auth.js）
examples/       示例 deck 与阅读页视觉样稿（proposal-demo.html）
docs/           PRD、市场研究、商业模式、v1 构建方案
```

## 后台（apps/web）

面向外贸公司的方案工作台：新建方案 → 发布短链 + 二维码 → 客户在手机上打开 → 每页停留 / 国家 / 设备进看板 → 邮件 / 企微 / 钉钉提醒。

```bash
# 1. 数据库：Neon 建一个项目，复制 pooled 连接串；本地也可以用任意 Postgres
cp apps/web/.env.example apps/web/.env.local   # 填 DATABASE_URL、AUTH_SECRET，RESEND_API_KEY 可先留空
npm install
npm run db:migrate                             # 建表（drizzle-kit migrate）
npm run dev                                    # http://localhost:3000
```

- 项目有三种：方案、汇报，以及自由页面。自由页面由 AI 写成一整页 HTML，用对话修改，配图可以上传，也可以让 AI 生成；预览在沙箱 iframe 里，同一时间只有一个人在改。
- 登录是邮箱魔法链接。没配 Resend 时链接直接打印在终端。
- 第一个登录的人创建公司空间并成为管理员（个人使用可以跳过，用自己的名字署名），在「设置」里邀请业务员、填企微 / 钉钉机器人 Webhook。
- 部署到 Vercel + Neon：步骤见 `docs/deploy-vercel.md`。Root Directory 选 `apps/web`，环境变量见 `apps/web/.env.example`；`npm run build` 会先跑迁移再构建，在 Vercel 上只有正式站的构建才跑迁移。合并只进 `main`，不会上线；只有 `production` 分支更新才会部署正式站，步骤见同一份文档的「更新正式站」。
- PDF 导出在 Vercel 上使用 `@sparticuz/chromium`，本地用 `CHROMIUM_PATH` 指向任意 Chromium。
- AI 功能走兼容 OpenAI 的接口，需要 `OPENAI_API_KEY`。地址默认是 OpenRouter（`https://openrouter.ai/api/v1`），可用 `OPENAI_BASE_URL` 换成别的服务；模型默认 `anthropic/claude-sonnet-5.6`，可用 `OPENAI_MODEL` 覆盖；自由页面里的 AI 配图用图片模型，默认 `google/gemini-nano-banana-3`，同样走 OpenRouter，可用 `OPENAI_IMAGE_MODEL` 覆盖；需要限制单次输出时设 `OPENAI_MAX_TOKENS`。模型必须支持结构化输出（structured outputs）。`WEBDECK_AI_MOCK=1` 时不调用任何模型，返回固定样稿。Excel / CSV 不走模型，按表头直接解析。
- 上传的文件按内容识别格式，不只看扩展名，改错扩展名或没有扩展名的文件也能读。能读出文字的格式：
  - Word 类：`.docx`、`.doc`、`.wps`、`.odt`、`.rtf`。
  - 演示类：`.pptx`、`.ppt`、`.dps`、`.odp`，每页幻灯片一页。
  - 表格类：`.xlsx`、`.xls`、`.et`、`.ods`、`.numbers`、`.csv`、`.tsv`，以及扩展名是 `.xls` 而内容是 HTML 表格或文本的导出文件。
  - PDF、EPUB，以及 `.txt`、`.md`、`.html`、`.json`、`.xml`、`.yaml`、`.log` 等文本。文本和 CSV 先按字节序标记和 UTF-8 解码，不是 UTF-8 时按 GBK（gb18030）解码。HTML 去掉标签、脚本和样式。
  - 图片：PNG、JPEG、GIF、WebP，单张不超过 4 MB。
  - 读不了的文件记为失败，并写明原因，不会把乱码存进去：有密码保护的 Office 文件和 PDF、`.pages` / `.key`、压缩包、其他二进制文件、读不出任何文字的文件。
- 上传的文档里有图片时（`.docx`、`.pptx`、`.odt`、`.odp` 里的图，或直接上传的图片），会把图片交给能看图的模型，把读到的内容写进文档文字里。默认用 `OPENAI_MODEL` 同一个模型，可用 `OPENAI_VISION_MODEL` 换成别的能看图的模型。`.doc`、`.ppt`、`.wps`、`.dps`、`.rtf`、EPUB 里的图片不读。
- PDF 逐页处理。没有文字的扫描页渲染成图片，由看图模型逐字转写，结果作为这一页的文字。有文字又有较大图片（图片占页面 6% 以上）的页保留文字，再附上一行图片说明。渲染用 `@napi-rs/canvas`，没有它时 PDF 只读文字。
- 每个文件最多读 20 张图（PDF 的扫描页和带图页也算在内），所有图片合计等待 90 秒。超出上限或没读出来的扫描页会在文字末尾注明页码。
- 知识库文件上线前请配置 S3 兼容存储（`S3_*`），否则存在 Postgres 里（仅开发用）。

## 路线图

详见 [docs/PRD.md](docs/PRD.md)（产品 PRD）、[docs/business-model.md](docs/business-model.md)、[docs/research.md](docs/research.md)。

- [x] **v0.1 格式 + 运行时**：Markdown → 单文件 HTML，放映/文章双模式，逐步出现，备注，打印 PDF
- [x] **v0.2 发布与追踪**（M1）：后台 + 短链 + 二维码 + 密码 / 有效期 / 留邮箱门禁、每页停留追踪、首次打开 / 按钮点击提醒（邮件、企微、钉钉）、版本回退、PDF 导出、管理员看板
- [x] **v0.3 方案 agent**（M3）：知识库导入（PDF / Excel / CSV / PPT / Word / 网页）→ 带页码来源的产品卡片 → 审核；一句话生成八段式方案，缺失事实标「待补充」；选中一页对 agent 说一句话改写；多语言翻译 + 术语表锁定 + 阅读端自动选语言 / RTL
- [ ] **v0.4 方案内动作 + 导出**：询价按钮、WhatsApp、PDF / PPTX
- [ ] **v0.5 团队与集成**：企微 / 钉钉 / 外贸 CRM、自定义域名、API

## License

[PolyForm Noncommercial 1.0.0](LICENSE)。代码公开，可以用于非商业用途。

用 Allpage 做的页面归你用，商业用途也可以，见 [LICENSE-PAGES.md](LICENSE-PAGES.md)。第三方内容按它们各自的授权，见 [THIRD-PARTY.md](THIRD-PARTY.md)。
