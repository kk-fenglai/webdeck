# WebDeck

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

HTML 天然满足这些：任何设备都能打开、能放交互内容、能被 AI 精确读写（它就是文本）、能托管成链接、能埋点。缺的只是一个**约定好的格式**和一套**顺手的工具链**。WebDeck 就是做这件事的。

## 核心理念

1. **单文件即演示**：输出一个自包含的 `.html`，CSS/JS 全部内联，离线可用，邮件附件可发。
2. **两种阅读模式**：电脑上是 16:9 放映模式；手机上自动切换成可滚动的"文章模式"，没人会在手机上横屏翻 PPT。
3. **AI 可编辑**：源文件是 Markdown，产物是语义化 HTML（每页一个 `<section class="slide">`），大模型可以按页精确修改，而不是重画整份文档。
4. **兼容旧世界**：打印 / 导出 PDF 时一页一张 16:9；后续支持 PPTX ⇄ WebDeck 互转。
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
| `M` | 放映模式 ⇄ 文章模式 |
| `F` | 全屏 |
| `N` | 显示 / 隐藏演讲者备注 |

URL 会同步当前页（`#/3`），可以直接分享"第 3 页"的链接。

## 项目结构

```
runtime/   webdeck.css + webdeck.js — 放映运行时（零依赖）
cli/       webdeck.mjs — Markdown → 单文件 HTML
examples/  示例 deck
docs/      PRD 与路线图
```

## 路线图

详见 [docs/PRD.md](docs/PRD.md)（产品 PRD）、[docs/business-model.md](docs/business-model.md)、[docs/research.md](docs/research.md)。

- [x] **v0.1 格式 + 运行时**：Markdown → 单文件 HTML，放映/文章双模式，逐步出现，备注，打印 PDF
- [ ] **v0.2 发布与追踪**：`webdeck publish` 短链、打开提醒、每页停留、老板看板
- [ ] **v0.3 方案 agent**：知识库导入（PDF / Excel / 旧 PPT）、多语言生成、来源标注
- [ ] **v0.4 方案内动作 + 导出**：询价按钮、WhatsApp、PDF / PPTX
- [ ] **v0.5 团队与集成**：企微 / 钉钉 / 外贸 CRM、自定义域名、API

## License

MIT
