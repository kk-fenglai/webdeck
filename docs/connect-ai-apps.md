# 把 Allpage 接入你的 AI 应用

Allpage 提供一个 MCP 接口。接上之后，你在 Claude Code、Cursor、Codex、WorkBuddy 这类支持 MCP 的 AI 应用里说一句“把这些材料做成网页”，它就会在 Allpage 里生成一份网页，并把链接给你。

接口地址是 `<Allpage 地址>/api/mcp`，设置里“个人账号”的“连接 AI 应用”一栏一直显示这个地址，可以直接复制。连接有两种方式：

- **登录连接**：Claude 和 ChatGPT 用。只填地址，登录 Allpage，点同意，不用令牌。
- **访问令牌**：给不能登录的应用用。

## 登录连接

1. 在 Claude 里添加自定义连接器，填上接口地址。用 Claude Code 的，在终端里先执行 `claude mcp add --transport http --scope user allpage <Allpage 地址>/api/mcp`，再执行 `claude mcp login allpage`。两条命令设置里都有，地址已经填好，各有复制按钮。要一条一条执行：一起粘贴时，第二条会丢。
2. 浏览器打开 Allpage，登录。在几个空间里的人选一个空间。
3. 点“同意并连接”，自动回到原来的应用。

- 一个连接只属于一个空间。要换空间，断开后重新连接。
- 设置里能看到每个连接、什么时候连的、最近什么时候用过，可以单个断开，断开立刻失效。连了几个时，会标出最近用的是哪一个。
- 改密码、被移出公司后，连接立刻失效。60 天没用过也要重新连接。
- 文件也能原样交给 Allpage，不用令牌，见下面“登录连接怎么交文件”。

**没有在真实的 claude.ai 和 ChatGPT 网页版里验证过**，按它们的官方文档写的。

### 登录连接怎么交文件

你同意让 Allpage 代写之后，AI 应用用 `add_files` 工具开一批上传，你不用碰令牌。文件有两条路进来，读法和你在网站上直接上传完全一样：

- **AI 应用能在你的电脑上执行命令时**（如 Claude Code），它自己把文件传上来，你什么都不用做。
- **不能执行命令时**，它给你一个上传页的链接。用连接时的那个账号打开，把文件拖进去，再回去告诉它“传好了”。

一批最多 10 个文件，每个最多 50 MB，30 分钟内有效；过期了让 AI 应用再开一批，已经收到的文件还在。断开连接、改密码、被移出公司后，还没用完的这一批立刻失效。链接只有你自己登录后才能用，转发给别人没有用。

**没有在真实的 claude.ai、ChatGPT 和 Claude Code 里验证过**：命令和上传页用脚本和浏览器走过，AI 应用会不会自己选对这一步还没试过。

下面讲的是用访问令牌连接。

## 能做什么

| 你说的话 | AI 应用做的事 |
| --- | --- |
| “把刚才聊的做成网页” | 自己写好内容，新建一份只有你能看的网页，给你工作台链接 |
| “把这份 PDF 和这个网址做成网页” | 自己读材料、写网页，再存进 Allpage。材料很多、很大或表格数字多时，可能问你一次要不要让 Allpage 的 AI 代写（收费），你同意了才开始 |
| “做一个活动落地页（自由页面）” | 做成自由页面：一整页自己设计版式的 HTML 网页 |
| “列出我的网页” | 列出你创建的幻灯片和自由页面 |
| “把第三页改成表格” | 先读取，再修改，存成一个新版本 |
| “发布它” | 生成任何人都能打开的公开链接 |
| “删掉这个网页” | 删除你自己创建的这一份，连同版本和公开链接，不能恢复 |

AI 应用只在你明确说要删除时才删除，只能删你自己创建的。它不能改分享权限，也看不到别人分享给你的网页。

## 两种网页

**幻灯片（`kind: "slides"`，默认）。** 一页页 Markdown 幻灯片，套用 Allpage 的主题。可以滚动阅读，也能逐页放映、导出 PDF。

**自由页面（`kind: "page"`）。** 一整页自由滚动的 HTML 网页，版式和视觉自己设计，像活动页、产品介绍页。没有幻灯片、没有主题，不能放映，也不导出 PDF。你说要“网页”“落地页”“自由页面”而不是幻灯片时，AI 应用会做成这种。`read_page` 会把自由页面的完整 HTML 交给 AI 应用，方便它核对文字（工作台里页面显示在沙箱框架里，浏览器工具读不到）。

## 两种做法

**AI 应用自己写（`create_page`）。** 默认用这种，免费。AI 应用把对话、文件和网址里的内容整理成网页交给 Allpage，Allpage 只负责排版、保存、版本和发布。文件由 AI 应用自己读，所以表格里的成本、毛利这类内部列要靠它自己去掉；接入说明里要求它这样做，并告诉你去掉了什么。

**交给 Allpage 写（`generate_page`）。** 收费功能，你同意了才会开始。AI 应用只在它确实更省事时（文件很多或很大、表格里数字很多、它自己读不了）问你一次，你不同意就由它自己写。调用时必须带上 `user_agreed: true`，表示你已经同意；没有带，Allpage 会拒绝，什么也不写。AI 应用只给一句要求和材料，Allpage 用自己的 AI 读材料、写网页，和你在 Allpage 首页输入一句话、拖进文件是同一套流程。老版本 Office 文件、扫描的 PDF、图片都读得出来。

材料有三种给法，可以混用：

| 给法 | 说明 |
| --- | --- |
| 文字 | 直接写在调用里，最多 12 万字 |
| 网址 | Allpage 去抓取。可以是网页，也可以是能下载文件的链接。只能是公网地址 |
| 文件 | 先用一条命令上传，拿到文件编号，再把编号交给 `generate_page` |

文件和网址合计最多 10 个。

**生成是异步的。** `generate_page` 立刻返回网页编号、工作台链接和状态“生成中”，网页在这之后才写好，通常要半分钟到几分钟。AI 应用每 15 秒用 `read_page` 查一次，状态变成“已完成”或“失败”为止，失败时带原因。你也可以直接打开工作台链接，写好后刷新就能看到。生成中途 Allpage 重启的话，会自动重新生成一次；再被打断才报失败。

**可以指定名字。** 传 `title` 时网页用这个名字；不传时先用要求的开头当名字，写好后换成网页自己的标题。

**幻灯片的两种写法。** 默认 `mode: "read"`，按屏幕阅读的写法写；说“做成演示用的幻灯片”时，AI 应用会传 `mode: "present"`，按演讲的写法写。两种都是幻灯片，都能滚动阅读，也都能逐页放映。要自由页面请用 `kind: "page"`，不是 `mode`。

## 第一步：生成访问令牌

在 Allpage 打开“设置”里的“个人账号”，打开“用访问令牌连接”，起个名字，点“生成”。

页面会给出三样东西，各有复制按钮：令牌本身；请求头 `Authorization: Bearer <你的令牌>`；接入 Claude Code 的一条命令。大多数应用只要填两样：接口地址和这个请求头。

- 令牌只显示这一次，请当场复制。
- 令牌等同于你本人。不要交给别人，不要放进代码仓库。
- 不用了就在同一个地方点“撤销”，立刻失效。用它创建过的网页不受影响。
- 以前生成的令牌可以直接使用新增的功能，不用重新生成。

## 第二步：接入你的应用

下面每一节都写明了是否实际验证过。

### Claude Code

**已验证**：连接、新建、读取、修改、发布，在真实的 Claude Code 里跑通过。`generate_page` 和上传文件没有在 Claude Code 里跑过，只用协议脚本和 Codex 验证过。

生成令牌后，页面上会给出一条完整的命令，复制后在终端里执行：

```bash
claude mcp add --transport http --scope user allpage <Allpage 地址>/api/mcp --header "Authorization: Bearer <你的令牌>"
```

`--scope user` 让它在你电脑上的每个目录里都能用；不带的话，只在执行命令的那个目录里有效。执行 `claude mcp list`，看到 `allpage` 一行显示已连接，就接上了。

### Cursor

**未验证**：按 Cursor 的文档写的。

在 `~/.cursor/mcp.json`（只对一个项目生效时放在项目里的 `.cursor/mcp.json`）里加入：

```json
{
  "mcpServers": {
    "allpage": {
      "url": "<Allpage 地址>/api/mcp",
      "headers": { "Authorization": "Bearer <你的令牌>" }
    }
  }
}
```

保存后在 Cursor 的“设置 → MCP”里确认 `allpage` 已连接。

### Codex

**已验证**（2026-11-28，codex-cli 0.169.0）：真实的 Codex 连上后上传了一份扫描版 PDF，调用 `generate_page`，再用 `read_page` 轮询到页面写好。

Codex 调用会改动内容的工具前要你点同意。用 `codex exec` 无人值守运行时没有人点，调用会被拒绝；需要的话在下面的配置里加一行 `default_tools_approval_mode = "approve"`。

先把令牌放进环境变量 `WEBDECK_TOKEN`（见下面“上传文件”一节），再在 `~/.codex/config.toml` 里加入：

```toml
[mcp_servers.allpage]
url = "<Allpage 地址>/api/mcp"
bearer_token_env_var = "WEBDECK_TOKEN"
```

### WorkBuddy

**未验证**：按 WorkBuddy 的文档写的。

WorkBuddy 是桌面应用。在 `~/.workbuddy/mcp.json` 里加入：

```json
{
  "mcpServers": {
    "allpage": {
      "type": "http",
      "url": "<Allpage 地址>/api/mcp",
      "headers": { "Authorization": "Bearer <你的令牌>" }
    }
  }
}
```

WorkBuddy 的官方文档要求正式使用时地址必须是 `https://`。

### 千问办公（桌面端）

**2026-12-25 在正式站接通过**，步骤照[千问办公的官方文档](https://help.aliyun.com/zh/qwenwork/qw-connectors)。只试过列出网页，新建和发布还没试。

1. 打开千问办公桌面客户端，进入左侧的“扩展 → 连接器”，点右上角“+ 添加”，选“手动填写配置”。
2. 服务器类型选 Streamable HTTP，名称填 `allpage`，服务器地址填 `<Allpage 地址>/api/mcp`。
3. 在 Headers 里点“+ 添加 Header”，加上 `Authorization: Bearer <你的令牌>`，再点“添加”。

也可以选“粘贴 JSON 配置”，粘贴这一段：

```json
{
  "mcpServers": {
    "allpage": {
      "type": "streamable-http",
      "url": "<Allpage 地址>/api/mcp",
      "headers": { "Authorization": "Bearer <你的令牌>" }
    }
  }
}
```

官方文档没有写明它是从你的电脑上调用，还是从云端调用。如果是从云端调用，Allpage 要有公网的 `https://` 地址，也给不了电脑里的文件，只能给文字和网址。

**千问 App 和千问办公网页端：没证实。** 没有找到官方说明，不知道能不能添加自己的 MCP 服务。

### Claude 桌面版

**未验证**：按 `mcp-remote` 的文档写的。

桌面版通过一个叫 `mcp-remote` 的转接程序连接，需要电脑上装有 Node.js。打开“设置 → 开发者 → 编辑配置”，在 `claude_desktop_config.json` 里加入：

```json
{
  "mcpServers": {
    "allpage": {
      "command": "npx",
      "args": ["mcp-remote", "<Allpage 地址>/api/mcp", "--header", "Authorization:${WEBDECK_AUTH}"],
      "env": { "WEBDECK_AUTH": "Bearer <你的令牌>" }
    }
  }
}
```

保存后完全退出并重新打开 Claude 桌面版。

- `Authorization:` 后面故意不留空格，令牌整段放在 `env` 里。Windows 上的桌面版对参数里的空格处理有问题，这是转接程序文档给出的写法。
- 如果 Allpage 地址是 `http://` 开头，转接程序可能拒绝连接。这时在 `args` 末尾加上 `"--allow-http"`。

### claude.ai 网页版和手机版

用上面的“登录连接”。它们从云端调用，需要公网的 `https://` 地址。

## 地址

接口地址要让 AI 应用够得到：

- **从云端调用的应用**只能用公网的 `https://` 地址。
- **在你电脑上运行的应用**也可以用内网地址，只要这台电脑打得开。`http://` 开头的地址，要求 `https://` 的应用可能会拒绝。

## 上传文件

只有你同意让 Allpage 代写时才需要上传。登录连接的应用看上面“登录连接怎么交文件”，这一节讲用访问令牌的。AI 应用能在你的电脑上执行命令时（Claude Code、Cursor、Codex、WorkBuddy），它会自己上传文件。上传用的是同一个令牌，一条命令传一个文件：

```bash
curl -sS -F "file=@/路径/文件名.pdf" -H "Authorization: Bearer $WEBDECK_TOKEN" <Allpage 地址>/api/mcp/files
```

成功时返回文件编号：

```json
{ "file_id": "…", "name": "文件名.pdf", "kind": "pdf", "pages": 12 }
```

读不出来时返回原因，文件不会留下：

```json
{ "error": "Allpage could not read this file: …" }
```

为了让 AI 应用不用知道令牌原文，建议把令牌放进环境变量 `WEBDECK_TOKEN`，例如在 `~/.zshrc` 或 `~/.bashrc` 里加一行 `export WEBDECK_TOKEN=<你的令牌>`。AI 应用拿不到令牌时，会请你自己执行这条命令。

- 能读的格式和网站上传相同：Word、Excel、PowerPoint、PDF（含扫描件）、WPS、图片、纯文本等。
- 单个文件最多 50 MB。
- 部署在 Vercel 上时，一次请求最多只能带约 4.5 MB，更大的文件要分三步传：先问 Allpage 文件该传到哪里，再把文件直接传到存储，最后把存储位置告诉 Allpage。AI 应用从接入说明里知道这三步，会自己照做：

  ```bash
  curl -sS -H "Authorization: Bearer $WEBDECK_TOKEN" -H "content-type: application/json" \
    -d '{"name":"文件名.pdf","size":<字节数>,"type":"application/pdf"}' <Allpage 地址>/api/mcp/files
  # 返回 {"upload_url": …, "headers": …, "key": …}
  curl -sS -X PUT -H "content-type: application/pdf" --data-binary @/路径/文件名.pdf "<upload_url>"
  curl -sS -H "Authorization: Bearer $WEBDECK_TOKEN" -H "content-type: application/json" \
    -d '{"key":"<key>"}' <Allpage 地址>/api/mcp/files
  # 返回 {"file_id": …}，和一步上传的结果一样
  ```
- 表格里有成本、毛利、采购价这类像内部信息的列时，上传结果的 `internal_columns` 会列出列名。`generate_page` 默认不把这些列交给 Allpage 的 AI，并在 `left_out` 里写明去掉了哪几列。确实要用时，带上参数 `include_internal_columns: true`。`text` 里的文字、PDF 和 Word 没有列可以判断，请先自己删掉内部信息。
- 上传后没有用来生成网页的文件会留在服务器上，只有你自己的令牌和登录连接的应用能用它，界面上不显示。目前不会自动清理。

## 需要知道的几件事

- **新建的网页是私有的。** 只有你明确说“发布”，AI 应用才会生成公开链接。
- **改了已发布的网页，公开链接不会自动更新。** 它显示的仍是上次发布的内容，重新发布后才更新。
- **AI 应用不会覆盖你刚做的编辑。** 它修改前必须先读取。如果读取之后网页又被改过，这次修改会被拒绝，它会重新读取再改。网页还在生成时也不能修改。
- **你在浏览器里开着这份网页时，看不到实时改动。** 重新打开页面就能看到。
- **材料里没有的事实会被标成占位。** 两种做法都一样：对话或材料里没说过的数字、名字、原因不会被补全。交给 Allpage 写时，数字还会逐个对照文件，对不上的不保留。
- **数字的来源。** AI 应用自己写的数字在“数据”面板里标注为“来自 AI 应用”，可以手动修改。交给 Allpage 写的数字带有文件出处，和在 Allpage 里生成的一样。
- **只能抓取公网网址。** 内网地址、本机地址一律拒绝。读不到的网址会列在网页的来源里并写明原因，其余材料照常使用；所有材料都读不到时，这次生成失败。
- **上限。** 一份网页最多 60 页。每人每分钟最多 60 次调用，所有令牌和登录连接的应用合在一起。新建网页和让 Allpage 代写另有合理使用的上限，按你的账号算，网站和所有令牌、所有空间合在一起；碰到时会提示明天或过一会儿再试。每人最多 10 个令牌。
- **生成中途服务重启。** 这次生成会显示为失败，原因是“被中断”，不会一直停在“生成中”。重新发起即可。
