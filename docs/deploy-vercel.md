# 部署到 Vercel + Neon

正式环境的推荐组合：Vercel 跑网站，Neon 放数据库，Cloudflare R2 放上传的文件。适合用户主要在海外的情况。中国大陆访问 Vercel 不稳定，面向国内用户请改用国内服务器自建。

部署好以后有公网 `https://` 地址，分享链接谁都能打开，claude.ai 网页版、手机版这类从云端调用的 AI 应用也能通过 MCP 接入（见 `docs/connect-ai-apps.md`）。

## 需要准备的账号

| 服务 | 用途 | 说明 |
|---|---|---|
| Vercel | 运行网站 | Hobby 免费版即可。生成汇报和 MCP 接口单次最长运行 300 秒（Hobby 的上限），特别长的汇报可能在 5 分钟处被中断 |
| Neon | Postgres 数据库 | 地域选得离 Vercel 函数近一些 |
| Cloudflare R2 | 存放上传的文件 | 也可以用 AWS S3 等任何兼容 S3 的存储 |
| 域名 | 正式网址 | 在 Vercel 里绑定，证书自动签发 |
| Resend | 发登录邮件、邀请、查看提醒 | 不配时邮件发不出去，服务器日志里只记一行“没有配置邮件”（英文），不会打印登录链接 |
| OpenRouter | AI 生成 | 默认用 `google/gemini-4-neon`；也可以换成任何兼容 OpenAI 接口的服务 |

所有密钥都由你自己在 Vercel 后台填写，不要写进仓库里的任何文件。变量名和说明见 `apps/web/.env.example`。

## 1. Neon：建数据库

1. 在 Neon 新建一个项目，地域选择和 Vercel 函数相同或相近的地区。
2. 复制连接串（Connection string），选 pooled 那一种。它就是 `DATABASE_URL`。

不用手动建表。每次在 Vercel 上构建时，`npm run build` 会先执行数据库迁移。地址里含 `neon.tech` 时，代码会自动改用 Neon 的驱动。

## 2. R2：建存储桶

1. 在 Cloudflare R2 新建一个存储桶，比如 `webdeck`。
2. 新建一个 API 令牌，权限选「对象读写」，范围只给这个存储桶。记下 Access Key ID 和 Secret Access Key。
3. 端点地址是 `https://<你的 Cloudflare 账号 ID>.r2.cloudflarestorage.com`，地域填 `auto`。
4. **配置 CORS。** 浏览器会把文件直接传到存储桶，不经过 Vercel（Vercel 一次请求最多只能带约 4.5 MB，而网站允许上传 50 MB）。所以存储桶要允许你的网站发来的上传请求。在存储桶的「设置 → CORS 策略」里填：

   ```json
   [
     {
       "AllowedOrigins": ["https://你的域名"],
       "AllowedMethods": ["PUT"],
       "AllowedHeaders": ["content-type"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

   以后换域名，或者要在 Vercel 的预览地址上测试上传，就把那个地址也加进 `AllowedOrigins`。

## 3. Vercel：建项目

1. 在 Vercel 导入这个 GitHub 仓库。
2. **Root Directory 选 `apps/web`。** 框架会自动识别为 Next.js。
3. 函数地域（Settings → Functions → Region）选和 Neon 相同的地区。
4. 在 Settings → Environment Variables 里填：

   | 变量 | 值 |
   |---|---|
   | `DATABASE_URL` | 第 1 步的 Neon 连接串 |
   | `AUTH_SECRET` | 用 `openssl rand -base64 32` 生成一串 |
   | `NEXT_PUBLIC_APP_URL` | `https://你的域名` |
   | `OPENAI_API_KEY` | OpenRouter 的 API key |
   | `OPENAI_BASE_URL` | 可不填，默认 `https://openrouter.ai/api/v1` |
   | `OPENAI_MODEL` | 可不填，默认 `google/gemini-4-neon` |
   | `OPENAI_IMAGE_MODEL` | 可不填，默认 `google/gemini-nano-banana-3`，自由页面的 AI 配图用它，同样走 OpenRouter |
   | `RESEND_API_KEY`、`EMAIL_FROM` | 发信用 |
   | `S3_ENDPOINT`、`S3_BUCKET`、`S3_REGION`、`S3_ACCESS_KEY_ID`、`S3_SECRET_ACCESS_KEY` | 第 2 步的 R2 信息，`S3_REGION` 填 `auto` |

   不要填 `WEBDECK_AI_MOCK` 和 `CHROMIUM_PATH`。在 Vercel 上，导出 PDF 会自动使用 `@sparticuz/chromium`。

5. 部署。

`NEXT_PUBLIC_APP_URL` 是在构建时写进页面的。改了域名，要重新部署一次才会生效。

### 哪些分支不部署

Vercel 每天能部署的次数有上限，每个分支每推送一次就用掉一次。`apps/web/vercel.json` 让 `daily-snapshot`（每日快照）和 `wip/` 开头的分支不部署，其他分支照常。没做完、只想先存到 GitHub 的工作，推到 `wip/<名字>`；要看预览或准备合并时，再用 `fix/…`、`feat/…` 这类名字推送。分支里要有这个文件才生效，旧分支先并入 `main`。

### AI 用不了时看哪里

在 Vercel 的 Logs 里搜 `[webdeck] AI`。每一行写明是哪一种，后面的 `reason`、`limitSource` 是服务商给的原因代码。括号里是用户看到的意思。

| 日志里的话 | 去哪里，做什么 |
|---|---|
| `AI credit is used up`（额度用完） | 先看 `limitSource`。没有这一项，或是 `openrouter_credits`：到 [OpenRouter → Credits](https://openrouter.ai/settings/credits) 充值。`openrouter_key_limit`：调高这把密钥的消费上限。`openrouter_guardrail_budget`、`openrouter_workspace_budget`：调高预算，或等它重置。用别的服务商就到那家充值 |
| `AI credit does not cover this one request`（额度不够这一次） | 余额太低，到 OpenRouter → Credits 充值 |
| `AI call is waiting…`、`AI credit is held by requests in progress`（排队；排队后仍没轮到） | 余额偏低时，OpenRouter 限制同时进行的请求。偶尔出现不用管，经常出现就充值 |
| `AI stopped answering`、`AI ran out of time`（没有回应；到时间没写完） | 看 `textMs`，它是等到第一段字用了多少毫秒，`none` 表示一直没等到。经常出现，或这个数一直很大，说明模型变慢，可以换 `OPENAI_MODEL` |
| `AI declined the content`（内容被拦） | 是内容的问题，不用处理网站 |
| `AI is unavailable…`、`AI call failed` 且 `http` 是 401、403、404 | 检查 `OPENAI_API_KEY` 和 `OPENAI_MODEL` |

成功的请求也会记首字用时，在数据库 `generations` 表的 `input` 里，同样叫 `textMs`。

## 4. 绑定域名

在 Vercel 的 Settings → Domains 里添加域名，按提示在域名服务商那里加 DNS 记录。证书会自动签发。

## 5. 上线后

1. 用你自己的邮箱注册，第一个注册的人会成为管理员。**不要在正式环境使用本地测试账号。**
2. 在「设置」里邀请同事。
3. 要让 AI 应用接入，在「设置」里生成访问令牌，接口地址是 `https://你的域名/api/mcp`，详见 `docs/connect-ai-apps.md`。

## 检查清单

上线前在预览部署上走一遍：

- 新建一份汇报，在对话框里上传一个超过 5 MB 的文件（比如一份大 Excel），能正常读取。
- 在知识库上传文件，能出现在列表里。
- 导出一份中文方案的 PDF，打开后中文显示正常，不是方块。
- 分享链接在手机上能打开。
- 用 Claude Code 连 `https://你的域名/api/mcp`，能新建网页。

`scripts/e2e-uploads.mjs` 能自动检查上传。它会用 `E2E_EMAIL`、`E2E_PASSWORD` 指定的账号登录，并留下几个以 `VERIFY-` 开头的测试文件，所以只在接了单独 Neon 分支的预览部署上用，不要用在正式环境。

## 已知限制

- **限流按实例计算。** 每分钟 60 次调用、每小时 20 次生成，这些计数记在每个运行实例的内存里。Vercel 会同时开多个实例，所以实际上限会比这个数宽松。
- **没用上的上传不会自动清理。** 传到存储桶、但没有交给 WebDeck 读取的文件会一直留在存储桶里。可以在 R2 里设置生命周期规则，定期删除。
- **导出 PDF 时，西文装饰字体来自 Google Fonts。** 中文字体（Noto Sans SC、Noto Serif SC）随网站一起部署，不联网。Google 打不开时 PDF 照样能导出，西文改用备用字体；一直不响应时要多等约 20 秒。
- **每次在 Vercel 上构建，都会真的导出一次 PDF。** `scripts/check-pdf.mjs` 只用这个函数会带上的文件导出并核对内容，导不出来就让构建失败。本机构建后可以运行 `npm run check:pdf -w web`（需要 x64 的 Linux）。
