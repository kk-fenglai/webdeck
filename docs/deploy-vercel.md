# 部署到 Vercel + Neon

正式环境的推荐组合：Vercel 跑网站，Neon 放数据库，Cloudflare R2 放上传的文件。适合用户主要在海外的情况。中国大陆访问 Vercel 不稳定，面向国内用户请改用国内服务器自建。

部署好以后有公网 `https://` 地址，分享链接谁都能打开，claude.ai 网页版、手机版这类从云端调用的 AI 应用也能通过 MCP 接入（见 `docs/connect-ai-apps.md`）。

## 需要准备的账号

| 服务 | 用途 | 说明 |
|---|---|---|
| Vercel | 运行网站 | Hobby 免费版即可。上传文件、生成汇报和 MCP 接口单次最长运行 300 秒（Hobby 的上限），特别长的汇报可能在 5 分钟处被中断 |
| Neon | Postgres 数据库 | 地域选得离 Vercel 函数近一些 |
| Cloudflare R2 | 存放上传的文件 | 也可以用 AWS S3 等任何兼容 S3 的存储 |
| 域名 | 正式网址 | 在 Vercel 里绑定，证书自动签发 |
| Resend | 发登录邮件、邀请、查看提醒 | 不配时邮件发不出去，服务器日志里只记一行“没有配置邮件”（英文），不会打印登录链接 |
| OpenRouter | AI 生成 | 默认用 `anthropic/claude-sonnet-5.6`；也可以换成任何兼容 OpenAI 接口的服务 |

所有密钥都由你自己在 Vercel 后台填写，不要写进仓库里的任何文件。变量名和说明见 `apps/web/.env.example`。

## 1. Neon：建数据库

1. 在 Neon 新建一个项目，地域选择和 Vercel 函数相同或相近的地区。
2. 复制连接串（Connection string），选 pooled 那一种。它就是 `DATABASE_URL`。

不用手动建表。在 Vercel 上构建正式站时，`npm run build` 会先执行数据库迁移。预览部署默认不迁移，见「预览部署和数据库」。地址里含 `neon.tech` 时，代码会自动改用 Neon 的驱动。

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

1. 先看 GitHub 仓库里有没有 `production` 分支。没有就从 `main` 建一个，再到 Vercel 导入这个仓库：

   ```bash
   git fetch origin
   git push origin origin/main:refs/heads/production
   ```

   要在导入之前建。导入以后 Vercel 先把 `main` 当正式分支，这时再推 `production`，可能得到一次预览部署。这是推断，没有试过。
2. **Root Directory 选 `apps/web`。** 框架会自动识别为 Next.js。
3. 函数地域（Settings → Functions → Region）选和 Neon 相同的地区。
4. 在 Settings → Environment Variables 里填。每个变量都要选用在哪个环境：**`DATABASE_URL`、`AUTH_SECRET` 和所有 `S3_` 开头的变量，正式的值只选 Production，不选 Preview。** Preview 要用的话，另外填单独的测试库和测试存储桶。导入时就填好的变量，也到这里核对一遍。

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
   | `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET` | 可不填。两个都填了，登录页才有「使用 Google 账号登录」，见「打开 Google 和 Microsoft 登录」 |
   | `MICROSOFT_CLIENT_ID`、`MICROSOFT_CLIENT_SECRET` | 可不填。两个都填了，登录页才有「使用 Microsoft 账号登录」，见「打开 Google 和 Microsoft 登录」 |
   | `S3_ENDPOINT`、`S3_BUCKET`、`S3_REGION`、`S3_ACCESS_KEY_ID`、`S3_SECRET_ACCESS_KEY` | 第 2 步的 R2 信息，`S3_REGION` 填 `auto` |

   **勾上 Enable access to System Environment Variables**（在同一个页面）。构建时靠 Vercel 给的 `VERCEL` 和 `VERCEL_ENV` 分清正式站和预览。官方文档写的是勾上才提供这些变量。没勾时，预览可能被当成不在 Vercel 上，照样执行数据库迁移。

   不要填 `WEBDECK_AI_MOCK` 和 `CHROMIUM_PATH`。在 Vercel 上，导出 PDF 会自动使用 `@sparticuz/chromium`。

5. 点 **Deploy**，完成第一次部署。然后把正式分支从 `main` 改成 `production`：**Settings** → **Environments** → **Production**，在 **Branch Tracking** 里把 `main` 改成 `production`，点 **Save**。以后更新 `production` 分支就会部署正式站，见「更新正式站」。

`NEXT_PUBLIC_APP_URL` 是在构建时写进页面的。改了域名，要重新部署一次才会生效（对正式站当前那一次部署点 **Redeploy**）。

## 4. 绑定域名

在 Vercel 的 Settings → Domains 里添加域名，按提示在域名服务商那里加 DNS 记录。证书会自动签发。

## 5. 上线后

1. 用你自己的邮箱注册，第一个注册的人会成为管理员。**不要在正式环境使用本地测试账号。**
2. 在「设置」里邀请同事。对方要用收到邀请的邮箱登录，邀请 7 天内有效；邮件没发出去时，管理员可以复制链接转给对方。
3. 要让 AI 应用接入，接口地址是 `https://你的域名/api/mcp`：Claude 和 ChatGPT 登录就能连，别的应用在「设置」里生成访问令牌，详见 `docs/connect-ai-apps.md`。登录连接认的是 `NEXT_PUBLIC_APP_URL`：它要和用户填的地址完全一致，改了以后所有登录连接都要重新连。

### 让搜索引擎找到

首页和指南（`/guides/…`）可以被搜到，中文版的固定网址是 `/zh` 和 `/zh/guides/…`。其他页面都带 noindex：登录后的页面、登录页、客户的分享链接（`/p/…`）。`/sitemap.xml`、`/robots.txt`、`/llms.txt` 由 `apps/web/lib/public-site.ts` 生成，新增指南会自动进去。网址都用 `NEXT_PUBLIC_APP_URL`，填错了，搜索引擎就会收到错的网址。预览部署不给出这些内容，页面也都带 noindex。

第一次带着这些内容上线后：

1. 打开 `https://你的域名/sitemap.xml`，看里面的网址是不是正式域名。
2. 在 Google Search Console 和 Bing Webmaster Tools 里验证域名，提交这个 `sitemap.xml`。这一步要主人自己的账号。

## 更新正式站

合并 PR，代码只进 `main`，不检查，也不上线。主人同意上线以后，在 `main` 上检查一次，绿了才把 `production` 分支更新到那个提交，由 Vercel 自动部署。`apps/web/vercel.json` 只让 `production` 自动部署。这份文件管不到没有它的旧分支，见「预览部署和数据库」。

主人对产品体验官或 allpage-cloud 说上线，下面的步骤就由哪个 bot 做。同一时间只能有一个在上线。Vercel 的正式分支（Production Branch）必须是 `production`，新建一套时的设置见「3. Vercel：建项目」。

**不要手动部署 `main` 或别的分支来上线。** 得到的只是预览，不是正式站。

**部署正式站会自动改数据库。** 构建网站之前，会先执行还没执行过的数据库迁移。所以即使后面构建失败、网站还是旧版，数据库也可能已经改了。

### 上线步骤

1. **主人说“正式上线”，或者对普通改动说“合并并上线”。** 没有就不开始。两种说法都要等下面的检查绿了才上线。先确认另一个 bot 没有在上线，再告诉它你在准备上线。
2. **在 `main` 最新的提交上跑一次检查。** 先记下 [main 最上面那个提交](https://github.com/kk-fenglai/webdeck/commits/main) 的编号，再运行 `gh workflow run check.yml --ref main`。也可以在 [check 页面](https://github.com/kk-fenglai/webdeck/actions/workflows/check.yml) 点 **Run workflow**，分支选 `main`。
3. **核对检查结果。** 那次运行的提交编号和记下的一样，并且是绿的。`main` 又有新的合并，就从第 2 步重来。
4. **列出这次会上线什么。** `production` 会带上 `main` 里的全部改动，所以体验线和需求线的都要列。从上次上线到这个提交之间，新增了哪些 PR、各归哪条线、有没有数据库迁移：

   ```bash
   git fetch origin
   git log --first-parent --oneline origin/production..<提交编号>
   git diff --stat origin/production <提交编号> -- apps/web/drizzle
   ```

   涉及数据库、登录、收费的，不管主人说的是哪一句，都先再问一次，得到同意才继续。有数据库迁移的，把那个 PR 说明里的内容一起告诉主人：改了什么、旧版网站能不能照常运行、怎么退回。上次上线后退回过的话，正式站比 `production` 分支旧，要从正式站当前的那个提交开始列。

   把清单发给另一个 bot。它确认自己那条线没有问题，才做第 5 步。它没回，就不上线。怎么联系见 `AGENTS.md`。
5. **把 `production` 快进到这个提交。** 写完整的提交编号，不写 `main`，免得把刚合并、没检查过的代码带上去：

   ```bash
   git push origin <完整提交编号>:refs/heads/production
   ```

   只能快进。GitHub 拒绝这次推送，就是不能快进，停下来。绝不 force push。
6. **等 Vercel 部署成功。** 在 Vercel 的 **Deployments** 里点开这次部署，四样都要对：环境是 **Production**，提交编号和推上去的一样，状态是 **Ready**，标着 **Current**。如果是 **Staged**，还没有上线，见下面「退回之后再部署」。进不了 Vercel 后台，就请主人看。
7. **产品体验官到正式站走一遍这次改过的地方。** 打开正式网址，刷新，登录，打开一份已有的页面，再逐个看这次改的地方。产品体验官把结果告诉上线的 bot，由上线的 bot 告诉主人。
8. **上线的 bot 告诉另一个 bot，上线结束了。** 中途停下、不再继续的，也要告诉它。

**检查是红的、不能快进、环境不是 Production、部署失败，都停下来告诉主人。** 部署失败时，正式网址仍是旧版，但数据库可能已经改了。这次带数据库迁移的，先确认旧版还能正常使用，再处理失败。

只改了 Vercel 的环境变量或域名、代码不变时，不走上面的步骤：对正式站当前那一次部署点 **Redeploy**。它只重新构建那一次的代码，不能用来上新代码。

仓库现在是公开的。以后改回私有时要注意：Vercel 免费版只部署账号主人本人的提交，别人的提交推上去也不会部署。

### 过渡期：第一次自动部署成功之前

第一次自动部署成功以后，这一节就可以删。

`production` 分支已经建好，Vercel 的正式分支也已经改成它。让 `production` 自动部署的新 `apps/web/vercel.json` 还没有在 Vercel 上试过，不能确定推上去以后会不会自动部署。所以「上线步骤」的第 6 步先这样做：

1. 推完 `production`，在 **Deployments** 里找提交编号相同的部署。
2. **有，** 不管是在排队、在构建还是已经成功，就用这一次，不再手动建。
3. **没有，** 先查原因：Vercel 的正式分支是不是 `production`，推上去的那个提交里 `apps/web/vercel.json` 有没有让 `production` 部署。查清以后，再手动部署 `production` 分支：**Deployments** → **Create Deployment**，填 `production`。
4. 照第 6 步核对，环境要是 **Production**，提交编号要和推上去的一样。

### 出问题时退回上一版

1. 在 Vercel 的项目首页，找到 **Production Deployment** 那一块，点 **Instant Rollback**。
2. 选上一版，点 **Continue**，核对域名，点 **Confirm Rollback**。几秒内生效，不重新构建。

免费版（Hobby）也能用，但只能退回到紧挨着的上一版。

**退回的只是网站，数据库不会跟着退回。** 新版改过的表和数据保持原样，旧版可能读不了。带数据库改动的，按那个 PR 说明里的退回办法做。

**退回之后再部署：** 退回后，Vercel 不再把新的正式部署自动接到正式网址。修好的代码合并到 `main` 后，照「上线步骤」把 `production` 快进到新的提交，不要把 `production` 往回推。部署完是 **Staged**，请主人再到项目首页的 **Production Deployment** 那一块点 **Manage**，选新的那次部署，点 **Confirm**。以后就恢复正常。

### 预览部署和数据库

**哪些分支会有预览部署。** 分支里有现在这份 `apps/web/vercel.json` 的话，只有 `production` 自动部署。下面几种仍然可能产生预览部署：

- 还没并入最新 `main` 的旧分支，里面可能没有这个文件，一推送就部署。
- 别人从 fork 开的 PR，得到放行以后。
- 手动部署一个分支：**Deployments** → **Create Deployment**，填分支名。关掉自动部署的分支还能不能这样部署，Vercel 的文档没有明说，没有试过。

**预览部署默认不改数据库。** 在 Vercel 上，只有正式环境的构建会执行迁移，预览会跳过，并在构建日志里写明原因。旧分支里没有这道保护，有 `DATABASE_URL` 就会迁移。所以正式的 `DATABASE_URL` 只能选 Production，不能只靠这道保护。推旧分支、放行 fork 的 PR、手动部署之前，都先请主人核对 Preview 里没有填正式的数据库。

**要用预览，就给它单独的测试库。** 在 Settings → Environment Variables 里只为 Preview 填：

- `DATABASE_URL`：单独的测试库。不填的话，预览会构建失败。
- `PREVIEW_MIGRATE`：填 `1`，预览构建时就会对这个测试库执行迁移。其他值都不算。**这个库不是单独的测试库，就不要填。**

构建日志说没有 `VERCEL_ENV` 并失败时，去勾上「3. Vercel：建项目」里说的系统变量，再重新部署。

## 手动给账号加余额

余额以美元计。客户自己用银行卡充值，见「打开充值」。送余额或改正错账，只有能登录 Neon 的人做得到。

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

## 打开充值

默认关着。关着时余额页没有充值入口，也下不了单。它和代写收费分开，先开充值，自己充一笔再退掉，都对了再开收费。

1. 在 Stripe 后台把通知地址（webhook endpoint）设成 `https://你的域名/api/stripe/webhook`，类型选账号自己的事件，API 版本选 `2026-12-16.endive`，勾这七个事件：
   - `checkout.session.completed`
   - `refund.created`、`refund.updated`、`refund.failed`
   - `charge.dispute.funds_withdrawn`、`charge.dispute.funds_reinstated`、`charge.dispute.closed`
2. 在 Stripe 后台建一把限制权限的正式密钥：Checkout Sessions 可写，PaymentIntents、Refunds（有的界面写作 Charges and Refunds）、Disputes 可读，别的都不给。
3. 在 Vercel 的 Settings → Environment Variables 里只给 Production 填：

   | 变量 | 填什么 |
   |---|---|
   | `STRIPE_SECRET_KEY` | 第 2 步的密钥。正式站只收正式密钥，其他地方只收测试密钥 |
   | `STRIPE_WEBHOOK_SECRET` | 第 1 步那个通知地址的签名密钥，`whsec_` 开头 |
   | `TOPUP_ENABLED` | `1` |

4. 重新部署一次才生效。

要停止充值，只删 `TOPUP_ENABLED` 再部署，**两个密钥留着**：已经付了款的、以后退款和拒付的，还要靠它们记账。

三档金额和退款天数写在 `apps/web/lib/topup.ts` 开头。改退款天数时，下面查询里的 `14 days` 一起改。

**通知没处理成功时，** Stripe 会自己重发，最多三天，重发不会多加钱。日志里搜 `Stripe notice`，`payment` 是付款编号。过了三天还没好，修好以后在 Stripe 后台找到那个事件，手动重发。

### 给客户退款

规则：充值到账后 14 天内来信，扣掉到目前为止已经用的，剩下的退回（按 UTC 自然日算，从到账那天起，正好第 14 天来信仍在期限内；来信之后才处理的仍按来信那天算）。先存进来的先花，赠送的也一样；赠送的不退现金。余额是负数时，新充的钱先补上负数，补掉的暂时不能退。补掉的以后算谁的，看负数是怎么来的：

- **退款或拒付造成的：只是垫着。** 拒付赢回来，或者那笔退款失败、钱回来了，垫的就还给后充的那笔。早先花掉的，仍然算在当初付钱的那一笔上。
- **手工减余额造成的：算已经用掉，** 不会再还。

例（美元）：

| 依次发生 | 余额 | 第一笔最多可退 | 第二笔最多可退 |
|---|---|---|---|
| 1. 第一笔充 10，用掉 6.50 | 3.50 | 3.50 | 0 |
| 2. 银行收回第一笔 | −6.50 | 0 | 0 |
| 3. 第二笔充 20，其中 6.50 垫给第一笔 | 13.50 | 0 | 13.50 |
| 4. 又用掉 2 | 11.50 | 0 | 11.50 |
| 5. 第一笔赢回来，垫的 6.50 还给第二笔 | 21.50 | 3.50 | 18 |

下面的查询按账本的先后一笔一笔算：每次花钱，记在当时还有钱的最早一笔上。银行收回一笔充值期间花的是后面的钱，这笔赢回来以后，仍然算后面的钱花掉了。

**查出来的数只是上限，不等于可以退。** 账本不知道 Stripe 上的争议结束了没有，所以每一笔都要先在 Stripe 后台核对。争议（dispute）没有结束的，先挂起，一分都不退：争议期间 Stripe 不允许另外退款。

1. 登录 Neon，选正式库，打开 **SQL Editor**，把下面开头的邮箱换成客户的、把 `YYYY-MM-DD` 换成客户来信那天（按 UTC，例如 `2026-12-30`），运行：

   ```sql
   with recursive params as materialized (
     select lower(trim('customer@example.com')) as email, trim('YYYY-MM-DD') as mail_day
   ), parsed as materialized (
     select email, mail_day,
       case when mail_day ~ '^\d{4}-\d{2}-\d{2}$' then split_part(mail_day, '-', 1)::int end as y,
       case when mail_day ~ '^\d{4}-\d{2}-\d{2}$' then split_part(mail_day, '-', 2)::int end as m,
       case when mail_day ~ '^\d{4}-\d{2}-\d{2}$' then split_part(mail_day, '-', 3)::int end as d
     from params
   ), input as materialized (
     select email, mail_day,
       case when y between 2000 and 2100 and m between 1 and 12 and d between 1 and (
         case when m in (1, 3, 5, 7, 8, 10, 12) then 31
           when m in (4, 6, 9, 11) then 30
           when (y % 4 = 0 and y % 100 <> 0) or y % 400 = 0 then 29 else 28 end
       ) then make_date(y, m, d) end as mail_date,
       (now() at time zone 'UTC')::date as today_utc
     from parsed
   ), account as materialized (
     select b.id from balances b join users u on u.id = b.user_id join input on u.email = input.email
   ), entries as materialized (
     select l.* from ledger l join account on account.id = l.balance_id
   ), added as materialized ( -- 每一笔存入，充值和赠送都算，按先后编号
     select row_number() over (order by id) as n, id, created_at as at, ref, micros, kind = 'topup' as paid
     from entries where kind = 'topup' or (kind = 'adjustment' and ref is null and micros > 0)
   ), taken_back as materialized ( -- 退款和拒付，记在各自那一笔充值上
     select id, ref, micros from entries where kind = 'adjustment' and ref is not null
   ), walk as ( -- 从第一行账走到最后一行。spent：每笔存入花掉了多少；rest：还剩多少；owed：手工减掉、还没有钱来补的
     select 0::bigint as id, array_agg(0::numeric) as spent, array_agg(0::numeric) as rest, 0::numeric as owed, '{}'::jsonb as turns from added
     union all
     select e.id, now.spent, now.rest, now.owed,
       -- 后来退回的代写，记下当时花的是哪几笔
       case when e.kind = 'charge' and e.ref in (select ref from entries where kind = 'refund')
         then w.turns || jsonb_build_object(e.ref, now.taken) else w.turns end
     from walk w
     cross join lateral (
       select l.* from ledger l where l.balance_id = (select id from account) and l.id > w.id order by l.id limit 1
     ) e
     cross join lateral (
       select array_agg(spent + taken order by n) as spent, array_agg(free - taken order by n) as rest,
         max(due) - sum(taken) as owed, array_agg(taken order by n) as taken
       from (
         select *, greatest(0, least(free, due - (sum(free) over (order by n) - free))) as taken -- 先存的先花
         from (
           -- 花掉以后又被收回的，先用别的存入垫上，也是先存的先垫；每一行都重新算，所以钱回来了，垫的就还了
           select n, u.spent, due, greatest(0, least(own, sum(greatest(own, 0)) over (order by n) - sum(greatest(-own, 0)) over ())) as free
           from added a
           cross join lateral (
             select w.spent[a.n] - case when e.kind = 'refund' then coalesce((w.turns -> e.ref ->> (a.n - 1)::int)::numeric, 0) else 0 end as spent,
               w.owed + case when e.kind = 'charge' or (e.kind = 'adjustment' and e.ref is null) then greatest(0, -e.micros) else 0 end as due
           ) u
           cross join lateral (
             select case when a.id > e.id then 0
               else a.micros - u.spent + coalesce((select sum(t.micros) from taken_back t where t.ref = a.ref and t.id <= e.id), 0) end as own
           ) o
         ) f
       ) g
     ) now
   ), judged as (
     select a.*, i.mail_day, i.mail_date, i.today_utc,
       trunc(w.rest[a.n] / 1000000, 2) as dollars,
       i.mail_date > a.at::date + interval '14 days' as late,
       -- 有过拒付，而且还有钱没回来。争议还在进行，还是已经输了，账本分不出来
       exists (select from entries e where e.kind = 'adjustment' and e.ref = a.ref and e.reason = 'dispute')
         and (select sum(t.micros) from taken_back t where t.ref = a.ref) < 0 as disputed
     from added a cross join input i cross join (select rest from walk order by id desc limit 1) w where a.paid
   )
   select at as "到账时间", round(micros / 1000000.0, 2) as "美元", replace(ref, 'stripe:', '') as "付款编号",
     case when mail_date is null or mail_date > today_utc or at::date > mail_date or late then 0 else dollars end as "最多可退美元",
     case when mail_day in ('', 'YYYY-MM-DD') then '先填来信日期：把查询开头的 YYYY-MM-DD 换成客户来信那天（UTC）'
       when mail_date is null then '先检查来信日期：日期无效，请按 YYYY-MM-DD（UTC）填写'
       when mail_date > today_utc then '先检查来信日期：不能填将来的日期（按 UTC 算）'
       when at::date > mail_date then '不能退：这笔在来信之后才到账'
       when late then '不能退：超过 14 天'
       when dollars = 0 then '不能退：已经用完、退过，或被银行收回'
       when disputed then '先不要退：有拒付，Stripe 上确认争议已经结束才能退'
       else '先查 Stripe：确认没有进行中的争议才能退' end as "能不能退"
   from judged order by id desc;
   ```

2. 写着「不能退」的，到此为止。其余的，拿付款编号到 Stripe 后台搜到这一笔，**先看它的争议和退款记录：**
   - 有未结束的争议或银行询问（等待回应、审核中、申诉中，或银行询问中）：**挂起，不退。** 等 Stripe 写明赢了、输了，或询问关闭且未升级成争议（`warning_closed`），从第 1 步重新来。查询写着「先查 Stripe」的也可能有争议，通知还没到。
   - 有退款还在处理，或者 Stripe 上的退款和余额页对不上：等它有了结果、余额也对上了，从第 1 步重新来。
   - 没有争议，或争议和询问都已结束（含 `warning_closed`），也没有处理中的退款：继续第 3 步。写着「先不要退」的，争议结束后仍然会这样写，以 Stripe 上的结果为准。
3. **点退款之前再运行一次查询，** 按新的数退。从查完到点退款，客户可能又花了钱。
4. 在 Stripe 上点退款，金额填「最多可退美元」那一列的数。没用过且之前没退过的，这个数就是全额；已部分退过的只退剩下的。Stripe 上显示的可退金额更少时，先不要退，查清楚为什么。
5. 余额会自动减少，客户在余额页能看到这一笔。Stripe 当初收的手续费不会退给我们。

客户向银行拒付时，余额也会自动减少，赢回来会自动加回。钱已经花掉、不够减的，余额变成负数：在补上之前不能让 Allpage 的 AI 写，用自己的 AI 写不受影响。

## 打开代写收费

默认不收费。没有打开时，谁都不扣钱，也没有人因为余额不够被拦住。

1. 在 Vercel 的 Settings → Environment Variables 里给 Production 加 `BILLING_ENABLED`，值填 `1`。
2. 重新部署一次才生效。要停止收费，删掉它再部署。

**打开以后，余额不到 0.10 美元的账号不能让 Allpage 的 AI 写。** 所有老账号的余额都是 0，所以先打开充值，再打开收费。用自己的 AI 写不受影响。

每个账号默认按免费用户的倍数收费。改成付费用户，在 Neon 的 SQL Editor 里运行（改回去把 `paid` 换成 `free`）：

```sql
update users set plan = 'paid' where email = 'customer@example.com';
```

打开以后，客户的余额低于 1 美元，或本月花费超过客户自己在余额页设的数时，会收到一封提醒邮件。它和其他邮件用同一个 `RESEND_API_KEY`。页面上的提醒用同一个数。

1 美元这个数、倍数、“做一份大概多少钱”、配图是否收费、开始代写要有多少余额，都写在 `apps/web/lib/charging.ts` 开头。改倍数，“大概多少钱”跟着变；换模型要重新量，再改那里的数。

## 打开 Google 和 Microsoft 登录

两家可以分开打开，先后都行。没填变量时，登录页和以前一样。下面的网址以正式站 `https://allpage.zolzy.dev` 为例，换了域名要一起换。

1. **Google**：在 [Google Cloud](https://console.cloud.google.com/) 建一个 OAuth 客户端，类型选 Web application。
   - Authorized redirect URIs 填 `https://allpage.zolzy.dev/api/auth/callback/google`，一个字都不能差。
   - 权限只要 `openid`、`email`、`profile`。
   - 把应用发布出去（Publish）。停在 Testing 时，只有名单里的人能登录。
2. **Microsoft**：在 [Microsoft Entra](https://entra.microsoft.com/) 注册一个应用，账号类型选「任何组织的账号加个人 Microsoft 账号」。
   - 平台选 Web，Redirect URI 填 `https://allpage.zolzy.dev/api/auth/callback/microsoft-entra-id`。
   - 权限只要 `openid`、`email`、`profile`。默认带的 `User.Read` 用不到，可以删掉。
   - 在 Certificates & secrets 里新建 client secret，复制的是 **Value**，不是 Secret ID。它最长两年到期，请记下日期，到期前换新的，否则这个按钮会登录不了。
3. 在 Vercel 的 Settings → Environment Variables 填上面表里的变量，只选 **Production**。填完要重新部署一次才生效。
4. 用真的账号各登录一次，再到「个人账号」看能不能绑定和解绑。

要关掉一家，删掉它的变量再重新部署。用它登录过的人仍然可以用密码或邮件链接进来，账号和内容都在。

这两个按钮只在 `NEXT_PUBLIC_APP_URL` 写的那个网址上出现。别的网址（预览、`vercel.app`）没有在两家登记过，对方不会放行。

## 打开站长后台

站长后台路径是 `/site-admin`（只读），默认关闭：未配置 `SITE_ADMIN_EMAILS` 时，所有人访问页面和 `/api/site-admin/*` 接口都会收到 `404`。

1. 在 Vercel 的 Settings → Environment Variables 填 `SITE_ADMIN_EMAILS`，值为允许进入的站长邮箱（多个邮箱用英文逗号分隔，不区分大小写）。填完后重新部署生效。
2. **站长账号必须先完成邮箱验证**（`users.email_verified` 不为空）。未验证邮箱即使写在 `SITE_ADMIN_EMAILS` 里，访问 `/site-admin` 也会一律返回 `404` 且无法发验证码。
   - **如何验证**：用该邮箱通过「邮件登录链接」登录一次，或用同邮箱的 Google 账号登录一次，系统会自动写入 `email_verified`。
   - **如何确认**：在 Neon 的 SQL Editor 运行以下只读查询，确认 `email_verified` 有时间值：

     ```sql
     select email, email_verified from users where email = 'admin@example.com';
     ```

3. 登录后访问 `/site-admin`，输入发送到站长邮箱的 6 位一次性验证码（10 分钟有效，错 5 次立即作废）。验证通过后本登录会话内 2 小时有效；退出 Allpage 登录、改密码或点击「退出验证」后都会立即失效。

## 检查清单

第一次上线前走一遍。用预览部署来走的话，先照上面的「预览部署和数据库」给 Preview 填单独的测试库并让它迁移，再手动部署那个分支：

- 新建一份汇报，在对话框里上传一个超过 5 MB 的文件（比如一份大 Excel），能正常读取。
- 在知识库上传文件，能出现在列表里。
- 导出一份中文方案的 PDF，打开后中文显示正常，不是方块。
- 分享链接在手机上能打开。
- 用 Claude Code 连 `https://你的域名/api/mcp`，能新建网页。

`scripts/e2e-uploads.mjs` 能自动检查上传。它会用 `E2E_EMAIL`、`E2E_PASSWORD` 指定的账号登录，并留下几个以 `VERIFY-` 开头的测试文件，所以只在接了单独 Neon 分支的预览部署上用，不要用在正式环境。

## 已知限制

- **限流按实例计算。** 每分钟 60 次调用、每小时 20 次生成，这些计数记在每个运行实例的内存里。Vercel 会同时开多个实例，所以实际上限会比这个数宽松。
- **读上传的文件有上限。** 除了图片和 PDF，每份文件都在一个单独的进程里读，一次一份，最多用 1.3 GB 内存和 40 秒，排队最多 90 秒；收文件或取文件花的时间长，排队的时间就相应减少，保证整个请求在 300 秒内做完。超过就明确拒绝，并告诉上传的人原因；日志里有一行 `file not read`，写着格式、大小和原因。函数的内存不要调到 2 GB 以下。这些数在 `apps/web/lib/extract/read-limits.ts`。
- **每次构建都会用会带上的文件真的读一份 Excel 和一份 Word。** `apps/web/scripts/check-reader.mjs` 自己找出读文件的入口，有一个没带上读文件的程序，或者读不出来，就让构建失败，并写出是哪个入口。本机构建后可以运行 `npm run check:reader -w web`。
- **没用上的上传不会自动清理。** 传到存储桶、但没有交给 Allpage 读取的文件会一直留在存储桶里。可以在 R2 里设置生命周期规则，定期删除。
- **导出 PDF 时，西文装饰字体来自 Google Fonts。** 中文字体（Noto Sans SC、Noto Serif SC）随网站一起部署，不联网。Google 打不开时 PDF 照样能导出，西文改用备用字体；一直不响应时要多等约 20 秒。
- **每次在 Vercel 上构建，都会真的导出一次 PDF。** `scripts/check-pdf.mjs` 只用这个函数会带上的文件导出并核对内容，导不出来就让构建失败。本机构建后可以运行 `npm run check:pdf -w web`（需要 x64 的 Linux）。
