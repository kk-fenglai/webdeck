---
title: Allpage · PPT 的下一个形态是网页
theme: light
description: 一个 AI 原生、单文件、可分享的 HTML 演示格式
---

<!-- .class: cover -->
# PPT 的下一个形态<br>是网页

Allpage · AI 原生的 HTML 演示格式

???
开场：问一下在场的人，上一次在投影仪上放 PPT 是什么时候？

---

## 演示文稿的使用方式已经变了

<!-- steps -->
- 大部分 deck 是**发链接**给别人看的，不是在会议室放
- 接收方在**手机**上打开
- 初稿越来越多由 **AI** 生成
- 发出去以后，你想知道**对方有没有看**

---

<!-- .class: split -->
## 为什么是 HTML

### PPTX
- 压缩的 XML，AI 很难改
- 需要 Office 才能打开
- 手机上体验差
- 只能放静态内容

### HTML
- 就是文本，AI 能按页改
- 有浏览器就能打开
- 自动适配手机屏幕
- 能放图表和 Demo

---

## 一份 deck 只是一个文件

```bash
webdeck build deck.md -o deck.html
```

- 一个 `.html` 文件，CSS 和 JS 都内联在里面
- 离线可用，可以当邮件附件发
- `Ctrl + P` 打印出来就是一页一张的 PDF

---

## 路线图

| 版本 | 内容 |
| --- | --- |
| v0.1 | 格式 + 运行时 + Markdown 构建 ✅ |
| v0.2 | `generate` / `edit`：用 AI 生成和修改 |
| v0.3 | `publish`：分享链接 + 每页浏览统计 |
| v0.4 | PPTX ⇄ Allpage 互转 |
| v0.5 | 交互组件：图表、投票、可运行代码 |

---

<!-- .class: center -->
> 最好的 PPT，是一个链接。

按 **M** 切换放映 · 放映时按 **N** 显示备注 · **F** 全屏
