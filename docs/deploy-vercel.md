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
| OpenRouter | AI 生成 | 默认用 `anthropic/claude-sonnet-5.6`；也可以换成任何兼容 OpenAI 接口的服务 |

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
   | `OPENAI_MODEL` | 可不填，默认 `anthropic/claude-sonnet-5.6` |
   | `OPENAI_IMAGE_MODEL` | 可不填，默认 `google/gemini-nano-banana-3`，自由页面的 AI 配图用它，同样走 OpenRouter |
   | `RESEND_API_KEY`、`EMAIL_FROM` | 发信用 |
   | `S3_ENDPOINT`、`S3_BUCKET`、`S3_REGION`、`S3_ACCESS_KEY_ID`、`S3_SECRET_ACCESS_KEY` | 第 2 步的 R2 信息，`S3_REGION` 填 `auto` |

   不要填 `WEBDECK_AI_MOCK` 和 `CHROMIUM_PATH`。在 Vercel 上，导出 PDF 会自动使用 `@sparticuz/chromium`。

5. 点 **Deploy**，完成第一次部署。以后推送和合并都不会自动部署，见「更新正式站」。

`NEXT_PUBLIC_APP_URL` 是在构建时写进页面的。改了域名，要重新部署一次才会生效（对正式站当前那一次部署点 **Redeploy**）。

## 4. 绑定域名

在 Vercel 的 Settings → Domains 里添加域名，按提示在域名服务商那里加 DNS 记录。证书会自动签发。

## 5. 上线后

1. 用你自己的邮箱注册，第一个注册的人会成为管理员。**不要在正式环境使用本地测试账号。**
2. 在「设置」里邀请同事。对方要用收到邀请的邮箱登录，邀请 7 天内有效；邮件没发出去时，管理员可以复制链接转给对方。
3. 要让 AI 应用接入，在「设置」里生成访问令牌，接口地址是 `https://你的域名/api/mcp`，详见 `docs/connect-ai-apps.md`。

## 更新正式站（手动部署）

推送代码、合并 PR 都只到 GitHub，不会部署。`apps/web/vercel.json` 关掉了所有分支的自动部署，包括 `main`。还没并入最新 `main` 的旧分支没有这个文件，推送时可能仍会产生预览部署。正式站什么时候更新，由你在 Vercel 后台决定。

**部署正式站会自动改数据库。** 构建网站之前，会先执行还没执行过的数据库迁移。所以即使后面构建失败、网站还是旧版，数据库也可能已经改了。

### 部署前看三件事

1. **检查是绿的。** 打开 [main 的提交列表](https://github.com/kk-fenglai/webdeck/commits/main)，最上面那个提交旁边是绿色的勾。红叉或黄点就先不部署。
2. **记下要部署的是哪个提交。** 就是最上面那个，记下右边的 7 位编号，比如 `789c141`。
3. **有没有数据库改动。** 打开 [数据库迁移的提交列表](https://github.com/kk-fenglai/webdeck/commits/main/apps/web/drizzle)。上次部署之后有新的提交，就是有。先看那个 PR 说明的开头，里面写了改什么、旧版网站能不能照常运行、怎么退回。看不明白就先问清楚再部署。

### 部署

1. 打开 Vercel，选这个项目，点左边的 **Deployments**。
2. 点 **Create Deployment**。
3. 填 `main`，部署 `main` 上最新的代码。
4. 点 **Create Deployment**，等它构建完。

第一次这样做时留意：Vercel 的文档没有明说关掉自动部署后这个按钮照常可用。如果它不让部署，正式站不受影响，还是旧版，先停下来问，不要改别的设置。

不要用 **Redeploy** 来上新代码。它重新构建你选中的那一次旧部署，不会去拿 `main` 的最新代码。只改了环境变量或域名、代码不变时才用它，选正式站当前那一次部署。

### 确认已经是新版

1. 在 **Deployments** 里点开刚才那次部署，环境是 **Production**，提交编号和你记下的一样，状态是 **Ready**。如果环境是 **Preview**，正式站没有更新，先停下来问。
2. 它标着 **Current**，表示正式网址已经指向它。如果是 **Staged**，还没有上线，见下面「退回之后再部署」。
3. 打开正式网址，刷新，登录，打开一份已有的页面，再看一眼这次改的地方。

构建失败时，正式网址仍是旧版。这次如果带数据库改动，先确认旧版还能正常使用，再处理失败。

### 出问题时退回上一版

1. 在 Vercel 的项目首页，找到 **Production Deployment** 那一块，点 **Instant Rollback**。
2. 选上一版，点 **Continue**，核对域名，点 **Confirm Rollback**。几秒内生效，不重新构建。

免费版（Hobby）也能用，但只能退回到紧挨着的上一版。

**退回的只是网站，数据库不会跟着退回。** 新版改过的表和数据保持原样，旧版可能读不了。带数据库改动的，按那个 PR 说明里的退回办法做。

**退回之后再部署：** 退回后，Vercel 不再把新的正式部署自动接到正式网址。修好后照常部署，再到项目首页的 **Production Deployment** 那一块点 **Manage**，选新的那次部署，点 **Confirm**。以后就恢复正常。

### 预览部署也会改数据库

部署 `main` 以外的分支，得到的是预览，不影响正式网址。但只要预览环境设了 `DATABASE_URL`，预览部署也会执行那个分支里的数据库迁移。请先在 Settings → Environment Variables 里核对 Preview 用的是哪个数据库。**不要用预览部署去试带数据库改动的分支**，除非已经确认它连的是单独的测试库。

## 手动给账号加余额

余额以美元计。网站上没有加余额的页面，也没有任何网址能加，只有能登录 Neon 的人做得到。

1. 登录 Neon，选正式库，打开 **SQL Editor**。
2. 粘贴这一行，改掉引号里的内容和金额，点 **Run**：

   ```sql
   select * from adjust_balance('customer@example.com', 5.00, '试用', '试用-1号客户-第1次');
   ```

   依次是：对方的登录邮箱、美元金额、原因、这一笔的名字。
3. 看结果：`account` 是加给了谁，`balance_after` 是现在的余额，`already_done` 是 `f` 或 `false` 表示这次加上了。

**每一笔都起一个新名字。** 同一个名字再运行一次不会重复加，结果里 `already_done` 是 `t` 或 `true`。所以不确定刚才成功没有时，原样再运行一次就行。

加错了就再记一笔负数，例如 `-5.00`，名字换一个。余额不够减时会拒绝；确实要减成负数，在最后加一个 `, true`。账本里的行不能改也不能删。

核对账目。下面这一句没有结果，就是每个账号的余额都和它的账本对得上：

```sql
select b.user_id, b.micros, coalesce(sum(l.micros), 0) as from_ledger
from balances b left join ledger l on l.balance_id = b.id
group by b.id having b.micros <> coalesce(sum(l.micros), 0);
```

## 打开代写收费

默认不收费。没有打开时，谁都不扣钱，也没有人因为余额不够被拦住。

1. 在 Vercel 的 Settings → Environment Variables 里给 Production 加 `BILLING_ENABLED`，值填 `1`。
2. 重新部署一次才生效。要停止收费，删掉它再部署。

**打开以后，余额不到 0.10 美元的账号不能让 Allpage 的 AI 写。** 所有老账号的余额都是 0，所以先给要继续用的账号加余额，再打开。用自己的 AI 写不受影响。

每个账号默认按免费用户的倍数收费。改成付费用户，在 Neon 的 SQL Editor 里运行（改回去把 `paid` 换成 `free`）：

```sql
update users set plan = 'paid' where email = 'customer@example.com';
```

打开以后，客户的余额低于 1 美元，或本月花费超过客户自己在余额页设的数时，会收到一封提醒邮件。它和其他邮件用同一个 `RESEND_API_KEY`。1 美元这个数在 `apps/web/lib/account-alerts.ts` 开头。

倍数、配图是否收费、开始代写要有多少余额，都写在 `apps/web/lib/charging.ts` 开头。

## 检查清单

第一次上线前走一遍。用预览部署来走的话，要手动部署那个分支，并先看上面的「预览部署也会改数据库」：

- 新建一份汇报，在对话框里上传一个超过 5 MB 的文件（比如一份大 Excel），能正常读取。
- 在知识库上传文件，能出现在列表里。
- 导出一份中文方案的 PDF，打开后中文显示正常，不是方块。
- 分享链接在手机上能打开。
- 用 Claude Code 连 `https://你的域名/api/mcp`，能新建网页。

`scripts/e2e-uploads.mjs` 能自动检查上传。它会用 `E2E_EMAIL`、`E2E_PASSWORD` 指定的账号登录，并留下几个以 `VERIFY-` 开头的测试文件，所以只在接了单独 Neon 分支的预览部署上用，不要用在正式环境。

## 已知限制

- **限流按实例计算。** 每分钟 60 次调用、每小时 20 次生成，这些计数记在每个运行实例的内存里。Vercel 会同时开多个实例，所以实际上限会比这个数宽松。
- **没用上的上传不会自动清理。** 传到存储桶、但没有交给 Allpage 读取的文件会一直留在存储桶里。可以在 R2 里设置生命周期规则，定期删除。
- **导出 PDF 时，西文装饰字体来自 Google Fonts。** 中文字体（Noto Sans SC、Noto Serif SC）随网站一起部署，不联网。Google 打不开时 PDF 照样能导出，西文改用备用字体；一直不响应时要多等约 20 秒。
- **每次在 Vercel 上构建，都会真的导出一次 PDF。** `scripts/check-pdf.mjs` 只用这个函数会带上的文件导出并核对内容，导不出来就让构建失败。本机构建后可以运行 `npm run check:pdf -w web`（需要 x64 的 Linux）。
