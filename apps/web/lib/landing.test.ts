// The home page before and after signing in: the buttons for getting in lead a signed-in person straight to their projects.
import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before, mock } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createElement, type ComponentType } from "react";
import { encode } from "next-auth/jwt";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { I18nProvider } from "@/components/i18n";
import { db } from "./db";
import { users } from "./db/schema";
import { markup } from "./test-markup";
import type { Lang } from "./i18n/core";

// the page's style sheet means nothing here
createRequire(import.meta.url).extensions[".css"] = () => {};
before(async () => {
  await migrated();
  await db.insert(users).values({ id: "zhou", email: "zhou@example.com", name: "Zhou Qing", sessionVersion: 2 });
});
const session = (sessionVersion: number) => encode({ token: { sub: "zhou", sessionVersion }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" });

/** What the server sends to someone with this sign-in, "" for none, and how often it asked the database. */
async function home(lang: Lang, signIn: string, select: () => unknown = db.select.bind(db)) {
  const { default: Home } = await import("../app/page");
  const asked = mock.method(db, "select", select as typeof db.select);
  try {
    const { value } = await actAs("", () => Home(), { session: signIn, cookies: { lang } });
    const html = await markup(createElement(AppRouterContext.Provider, { value: {} as never }, createElement(I18nProvider as ComponentType<{ lang: Lang; timeZone: string }>, { lang, timeZone: "UTC" }, value)));
    const links = [...html.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/g)].map(([, href, inner]) => [inner.replace(/<[^>]+>/g, "").replace("• ", "").trim(), href]);
    return { html, asked: asked.mock.callCount(), to: (path: string) => links.filter(([, href]) => href.startsWith(path)) };
  } finally { asked.mock.restore(); }
}

const WORDS = {
  zh: { signIn: "登录", start: "免费开始", have: "已有账号？登录", signUp: "注册", enter: "进入工作台", kept: ["试一试", "去试试", "注册试用"] },
  en: { signIn: "Sign in", start: "Start free", have: "Have an account? Sign in", signUp: "Sign up", enter: "Open workspace", kept: ["Try it", "Try it", "Try it free"] },
} as const;
for (const lang of ["zh", "en"] as const) {
  const w = WORDS[lang];
  const outside = [[w.signIn, "/login"], [w.start, "/login?mode=register"], [w.start, "/login?mode=register"], [w.start, "/login?mode=register"], [w.have, "/login"], [w.signIn, "/login"], [w.signUp, "/login?mode=register"]];
  const gettingIn = (links: string[][]) => links.filter(([name]) => [w.signIn, w.start, w.have, w.signUp].includes(name as never));

  test(`${lang}: signed out, the home page is as it was and the database is not asked`, async () => {
    const page = await home(lang, "");
    assert.deepEqual(gettingIn(page.to("/login")), outside);
    assert.deepEqual([page.to("/home"), page.html.includes(w.enter), page.asked], [[], false, 0]);
  });

  test(`${lang}: signed in, every button for getting in opens the workspace, once in each place, and the page does not say who it is`, async () => {
    const page = await home(lang, await session(2));
    assert.deepEqual(page.to("/home"), Array(4).fill([w.enter, "/home"]), "the bar, the top, why Allpage, and the footer");
    assert.deepEqual(gettingIn(page.to("/login")), []);
    for (const name of w.kept) assert.ok(page.to("/login").some(([n]) => n === name), name);
    assert.doesNotMatch(page.html, /Zhou|zhou/);
  });

  test(`${lang}: a sign-in that no longer counts is signed out`, async () => {
    assert.deepEqual(gettingIn((await home(lang, await session(1))).to("/login")), outside);
  });

  test(`${lang}: signed in while the database fails, the home page still opens, signed out, and the log says why without saying who`, async () => {
    const log = mock.method(console, "error", () => {});
    try {
      const failing = () => { throw Object.assign(new Error("no answer for zhou@example.com"), { code: "ECONNREFUSED" }); };
      const page = await home(lang, await session(2), failing);
      assert.deepEqual([gettingIn(page.to("/login")), page.to("/home"), page.asked], [outside, [], 1]);
      const lines = log.mock.calls.map((c) => c.arguments.join(" "));
      assert.equal(lines.length, 1);
      assert.match(lines[0], /^\[webdeck\] home page sign-in .*"code":"ECONNREFUSED"/);
      assert.doesNotMatch(lines[0], /zhou/i);
    } finally { log.mock.restore(); }
  });
}

const NEW_DETAILS: Record<Lang, string[]> = {
  zh: [
    "用自己的 AI 写、发布链接，都免费",
    "你登录账号后制作和发布，买家在浏览器里打开链接，不用下载附件",
    "价格变了，改完点“发布更新”，不用再发一遍",
    "Excel 里有成本、毛利这类列时，AI 动笔前会先问你带不带",
    "浏览器直接看，不装应用",
    "发到邮件、企业微信或钉钉群",
    "在浏览器里打开链接",
    "PDF、Excel、CSV、PPT、Word，单个不超过 50 MB",
    "每个字段都标着出自哪个文件、哪一页",
    "表格里的成本、毛利列不收进卡片",
    "一次放 10 个文件，图片也行",
    "点中一页，说一句话，只改这一页",
    "改坏了，能退回之前任何一版",
    "可以要求对方留邮箱才能查看",
    "改完再发布，链接不变",
    "幻灯片支持 9 种语言，共用一个链接",
    "提醒发到邮件、企业微信或钉钉群",
    "同一台设备第几次打开，也有记录",
    "你和同事自己打开，不计入",
    "Word、Excel、PPT、PDF 和图片，一次最多 10 个",
    "写清给谁、什么产品、价格、起订量和交期，没定的也说",
    "先选一个，之后也能换",
    "发到 WhatsApp、发邮件，或把二维码贴在展会样品上",
    "看对方在哪一页停得久，排出先联系谁",
    "同一份方案发给多位买家，看谁打开了",
    "先联系反复打开、在报价页停得久的",
    "本周发出几份、几份被打开、几份没动静",
    "每个数字都查得到出自哪张表的哪一格",
    "按部门设置谁能看、谁能改",
    "在浏览器里看，不用下载附件",
    "谁能打开我的链接？",
    "由你决定。发布时可以设密码，或者要求对方留下邮箱才能查看。制作、发布和看阅读记录，都要先登录你的账号。",
    "买家知道阅读会被记录吗？",
    "页面底部有一句话，写明会记录哪些访问信息。幻灯片滚到最后能看到，放映时不显示；自由页面一直显示在窗口底部。",
    "表格里的成本价会被写进方案吗？",
    "Excel 或 CSV 里有成本、毛利这类列时，AI 开始写之前会先问你。给客户看的，选“不带，开始写”。发出前仍请自己看一遍。",
    "能用我自己的 ChatGPT 或 Claude 写吗？",
    "能。在“个人账号”里复制连接地址，填进 Claude 或 ChatGPT，登录 Allpage 后点同意。由它们写，不收费。材料很多时，它可能问你要不要交给 Allpage 代写，那是收费的，你同意了才开始。",
    "展会上拿到二十张名片，一份方案、一个链接就够。",
    "材料是三张月度销售表和十二份周报。",
    "数字、单位和链接在翻译时不会被改动。",
    "上传、核对、点通过，AI 就能引用",
    "不用写得长，把事实说全就行",
    "表格和周报交给 AI，你核对数字、补上原因",
    "用打开次数和每页停留，排出先后",
  ],
  en: [
    "Free to write with your own AI and publish links",
    "You sign in to make and publish. Buyers open the link in a browser, with no attachment to download",
    "When a price changes, click Publish update. No need to resend",
    "If a spreadsheet has cost or margin columns, the AI asks before using them",
    "In the browser, no app to install",
    "By email, WeCom or DingTalk group",
    "The link opens in a browser",
    "PDF, Excel, CSV, PowerPoint and Word, up to 50 MB each",
    "Every field shows the file and page it came from",
    "Cost and margin columns in spreadsheets stay out of the cards",
    "Up to 10 files at a time, images too",
    "Pick a page, say what to change, and only that page changes",
    "Go back to any earlier version",
    "Ask for an email before it opens",
    "Publish again and the link stays the same",
    "Slides in 9 languages on one link",
    "Alerts by email, WeCom or DingTalk group",
    "Shows how many times a device has opened it",
    "Opens by you and your colleagues are not counted",
    "Word, Excel, PowerPoint, PDF and images, up to 10 at a time",
    "Say who it is for, the product, price, MOQ and lead time, and what is still open",
    "Choose one now, change it later",
    "By WhatsApp or email, or put the QR code on a trade show sample",
    "See which page held them longest and decide who to call first",
    "Sends one proposal to many buyers and sees who opened it",
    "Calls first those who came back and stayed on the price page",
    "How many went out this week, were opened, or got no response",
    "Every number traces back to a sheet and cell",
    "Sets who can view and who can edit, by department",
    "Reads in a browser, with no attachment to download",
    "Who can open my link?",
    "You decide. When you publish, you can set a password or ask for an email first. To make, publish and see who read it, you sign in to your account.",
    "Do buyers know their reading is recorded?",
    "A line at the foot of the page says what is recorded. In slides it is at the end of the scroll and hidden while presenting. On free pages it stays at the bottom of the window.",
    "Could cost prices in my spreadsheet end up in the proposal?",
    "When an Excel or CSV file has columns such as cost or margin, the AI asks before it starts. For a customer, choose to leave them out. Still read it through before you send.",
    "Can I write with my own ChatGPT or Claude?",
    "Yes. Copy the address from your account page into Claude or ChatGPT, sign in to Allpage and agree. Writing this way is free. With a lot of material it may offer to let Allpage write it. That costs money and starts only if you agree.",
    "Twenty business cards from a trade show, one proposal, one link.",
    "Made from three monthly sales sheets and twelve weekly reports.",
    "Numbers, units and links are left alone in translation.",
    "Upload, check and approve, and the AI can use them",
    "It need not be long. It needs the facts",
    "Hand over the sheets and notes, then check the numbers and add the reasons",
    "Rank buyers by opens and time on each page",
  ],
};

const EXISTING_COPY: Record<Lang, string[]> = {
  zh: [
    "外贸方案和部门汇报做成网页，手机三秒打开，每一页谁看了多久都有记录。",
    "30MB 的 PPT 在 WhatsApp 里打不开，发出去就没了下文。",
    "手机打开",
    "首次打开提醒",
    "要下载的附件",
    "导入 PDF 目录、Excel 报价和旧 PPT，整理成带来源的产品卡片。",
    "一句话说清客户和产品，附上目录和报价单。",
    "短链接加二维码，WhatsApp 里带预览卡片；可设密码和有效期，随时撤回。",
    "客户首次打开 60 秒内通知你，每页停留多久、从哪国打开一目了然。",
    "附上目录和报价单",
    "客户打开时收到提醒",
    "写方案、发链接",
    "在手机上打开链接",
    "买家坚持要文件怎么办？",
    "我的方案会被锁在这里吗？",
    "做一份、发一个链接，再从记录里看出先联系谁。",
    "拖入 Excel 和周报，AI 起草，每个数字都查得到出处。",
    "同一个链接，按读者的浏览器语言显示，型号和品牌名可以固定不译。",
    "怎样把旧 PPT 和报价单导进知识库",
    "客户都打开了，先跟进哪一位",
  ],
  en: [
    "Proposals and reports as web pages. They open on a phone in three seconds, and you see who read each page.",
    "Allpage turns proposals and reports into web pages.",
    "Opens on a phone",
    "First-open alert",
    "Attachments to download",
    "Import PDF catalogues, Excel price lists and old decks.",
    "Describe the buyer and product in one sentence and attach your catalogue and prices.",
    "A short link and QR code with a preview card in WhatsApp.",
    "Hear within 60 seconds of the first open, with time on each page and the country it was opened from.",
    "Attach your catalogue and price list",
    "Get alerted when the buyer opens it",
    "Writes and sends proposals",
    "Opens the link on a phone",
    "What if the buyer insists on a file?",
    "Are my proposals locked in?",
    "Make it once, send one link, and see from the records who to contact first.",
    "Drop in spreadsheets and weekly notes. The AI drafts it, and you can look up where each number came from.",
    "One link that follows the reader",
    "Bringing old decks and price lists into the knowledge base",
    "Everyone opened it. Who do you follow up first?",
  ],
};

for (const lang of ["zh", "en"] as const) {
  test(`${lang}: the home page shows all new detail copy while keeping existing copy`, async () => {
    const page = await home(lang, "");
    for (const line of NEW_DETAILS[lang]) assert.ok(page.html.includes(line), `missing new detail (${lang}): ${line}`);
    for (const line of EXISTING_COPY[lang]) assert.ok(page.html.includes(line), `missing existing copy (${lang}): ${line}`);
  });
}
