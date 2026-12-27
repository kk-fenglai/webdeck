// Temporary: fix/share-link in real browsers, against a production build and a real PostgreSQL.
//   walk.mts chromium | firefox | webkit desktop | phone zh | en      WALK_BEFORE=1: on main, only what was wrong there
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { spaces, type Kind } from "./seed.mts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt");
const SITE = process.env.SITE ?? "http://localhost:3000", before = !!process.env.WALK_BEFORE;
const [engine, view, lang] = process.argv.slice(2) as ["chromium" | "firefox" | "webkit", "desktop" | "phone", "zh" | "en"];
const part = `${before ? "before-" : ""}${engine}-${view}-${lang}`, phone = view === "phone";

// The words as they were settled, not taken from the site's own list.
const T = {
  zh: { share: "分享", more: "更多", publish: "发布", update: "发布更新", copy: "复制链接", copied: "已复制", link: "短链接", makes: "发布后得到一个短链接和二维码，复制到 WhatsApp 或邮件里就能发。", expired: "链接已过期", empty: "还没有内容。",
    manage: "只有可管理的人能生成对外链接", add: "添加协作者", visibility: "可见范围", people: "有权限的人", org: "组织内公开", private: "私密", live: "已发布第 1 版", window: { slides: "发布与分享", page: "发布" }, admins: "公司管理员" },
  en: { share: "Share", more: "More", publish: "Publish", update: "Publish update", copy: "Copy link", copied: "Copied", link: "Short link", makes: "Publishing gives you a short link and a QR code to paste into WhatsApp or email.", expired: "Link expired", empty: "Nothing here yet.",
    manage: "Only people who can manage this report can create a public link", add: "Add collaborators", visibility: "Visibility", people: "People with access", org: "Whole company", private: "Private", live: "Published v1", window: { slides: "Publish & share", page: "Publish" }, admins: "Company admins" },
}[lang];

let expected = 0, ran = 0, passed = 0;
type Check = (what: string, ok: boolean, more?: unknown) => void;
const until = async (ok: () => Promise<boolean> | boolean, ms = 10_000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await ok()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
/** `checks` parts of the walk; one that breaks off leaves its checks not run, which the count at the end shows. */
const step = async (name: string, checks: number, run: (check: Check) => Promise<void>) => {
  expected += checks;
  let mine = 0;
  const check: Check = (what, ok, more = "") => { mine++; ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${part}: ${name}: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 900)); };
  try { await run(check); } catch (e) { console.log(`FAIL ${part}: ${name} broke off`, String((e as Error).stack ?? e).slice(0, 900)); }
  if (mine !== checks) console.log(`FAIL ${part}: ${name}: ${checks} checks expected, ${mine} ran`);
};

const browser = await web("playwright-core")[engine].launch();
const c = await spaces(part, lang);
const contexts = new Map<string, any>();

/** A project as `who` has it, with its share window open: on a phone through the menu. */
async function share(who: string, project: { path: string }) {
  let context = contexts.get(who);
  if (!context) {
    context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, timezoneId: "Asia/Shanghai", locale: lang === "en" ? "en-GB" : "zh-CN", ...(engine === "chromium" ? { permissions: ["clipboard-read", "clipboard-write"] } : {}), ...(phone ? { hasTouch: true, ...(engine === "firefox" ? {} : { isMobile: true }) } : {}) });
    const cookies = [["lang", lang], ["tz", "Asia/Shanghai"], ["authjs.session-token", await encode({ token: { sub: c.id(who) }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" })]];
    await context.addCookies(cookies.map(([name, value]) => ({ name, value, url: SITE })));
    contexts.set(who, context);
  }
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const source = await (await page.goto(SITE + project.path, { waitUntil: "load", timeout: 60_000 })).text() as string;
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  const button = (name: string, inside: any = dialog) => inside.getByRole("button", { name, exact: true });
  const dialog = page.locator("dialog[open]");
  const text = async () => (await dialog.innerText() as string).replace(/\s+/g, " ");
  const title = async () => (await dialog.count() ? await dialog.locator("h2").first().innerText() : null) as string | null;
  const openShare = async () => {
    if (phone) { await button(T.more, page).click(); await page.getByRole("menuitem", { name: T.share, exact: true }).click(); } else await button(T.share, page).click();
    // the people in it come from the server
    await until(async () => (await text()).includes(T.admins));
  };
  await openShare();
  const top = async () => { const all = await text(); return all.slice(all.indexOf(T.share) + T.share.length, all.indexOf(T.add)).trim(); };
  const fits = () => page.evaluate(() => { const d = document.querySelector("dialog[open]")!; return document.documentElement.scrollWidth <= innerWidth + 1 && [...d.querySelectorAll("*")].every((e) => e.getBoundingClientRect().right <= d.getBoundingClientRect().right + 1); }) as Promise<boolean>;
  const shot = async (name: string) => {
    const data: Buffer = await page.screenshot({ type: "jpeg", quality: 45 });
    appendFileSync(`${process.env.SHOTS}.${part}`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${part}-${name} ${i} ${d}\n`).join(""));
  };
  return { page, source, dialog, button, text, title, top, fits, shot, openShare };
}
const KINDS: Kind[] = ["slides", "page"];

if (before) for (const kind of KINDS) await step(`${kind}, on main`, 3, async (check) => {
  const live = await share("boss", await c.project(kind, "company", "live", "live"));
  check("published: no link in the share window", !/\/p\//.test(await live.text()) && await live.top() === "", await live.text());
  await live.shot(`${kind}-live`);
  const fresh = await share("boss", await c.project(kind, "company", "new", "new"));
  check("not published: no word of publishing", await fresh.top() === "", await fresh.text());
  await fresh.shot(`${kind}-new`);
  const alone = await share("lin", await c.project(kind, "alone", "live", "live"));
  check("alone in one's own space: asks who in the company may see it", (await alone.text()).includes(T.org), await alone.text());
  await alone.shot(`${kind}-alone`);
});
else for (const kind of KINDS) {
  await step(`${kind}, published, a company's manager`, 6, async (check) => {
    const project = await c.project(kind, "company", "live", "live"), w = await share("boss", project), url = `http://localhost:3000/p/${await project.slug()}`;
    check("the window begins with the link and its copy button", await w.top() === `${T.link} ${url} ${T.copy}`, await w.text());
    check("it fits, and the rest is still there", await w.fits() && (await w.text()).includes(T.visibility) && (await w.text()).includes(T.people), await w.text());
    await w.shot(`${kind}-live`);
    await w.button(T.copy).click();
    check("copying says so", await until(async () => (await w.top()).includes(T.copied)), await w.top());
    const copied = engine === "chromium" ? await w.page.evaluate(() => navigator.clipboard.readText()) : url;
    const answer = await fetch(copied);
    check("what was copied opens without signing in", copied === url && answer.status === 200, [copied, answer.status]);
    await w.page.keyboard.press("Escape");
    check("Escape closes it", await until(async () => await w.title() === null), await w.title());
    await w.page.goto(`${SITE}${project.path}?tab=publish`, { waitUntil: "load" });
    check("the publish window has the same link", await until(async () => await w.title() === T.window[kind] && (await w.text()).includes(`${T.link} ${url} ${T.copy}`)), await w.title());
    await w.shot(`${kind}-publish-window`);
    await w.page.close();
  });

  await step(`${kind}, not published yet`, 6, async (check) => {
    const project = await c.project(kind, "company", "new", "new"), w = await share("boss", project);
    check("it says what publishing gives, with one button", await w.top() === `${T.makes} ${T.publish}` && await w.fits(), await w.text());
    await w.shot(`${kind}-new`);
    await w.button(T.publish).click();
    check("the button opens the publish window", await until(async () => await w.title() === T.window[kind]), await w.title());
    await w.page.waitForTimeout(800);
    check("which stays, and is the only one", await w.title() === T.window[kind] && await w.dialog.count() === 1, await w.title());
    await w.shot(`${kind}-new-publish`);
    await w.dialog.locator("button[type=submit]").last().click();
    check("publishing there works", await until(async () => (await w.text().catch(() => "")).includes(T.live), 20_000), await w.text().catch(String));
    await w.page.keyboard.press("Escape");
    await until(async () => await w.title() === null);
    await w.openShare();
    check("now Share has the link", await w.top() === `${T.link} http://localhost:3000/p/${await project.slug()} ${T.copy}`, await w.text());
    const again = await share("boss", project);
    check("also after loading the page again", (await again.top()).startsWith(T.link), await again.text());
    await w.page.close(); await again.page.close();
  });

  await step(`${kind}, in one's own space`, 5, async (check) => {
    const live = await share("lin", await c.project(kind, "alone", "live", "live"));
    check("alone, published: the link, and nobody to choose for", (await live.top()).startsWith(T.link) && !(await live.text()).includes(T.visibility) && await live.fits(), await live.text());
    await live.shot(`${kind}-alone`);
    const fresh = await share("lin", await c.project(kind, "alone", "new", "new"));
    check("alone, not published: the way to publish", await fresh.top() === `${T.makes} ${T.publish}` && !(await fresh.text()).includes(T.visibility), await fresh.text());
    await fresh.shot(`${kind}-alone-new`);
    const project = await c.project(kind, "two", "live", "live"), two = await share("wei", project), choice = (name: string) => two.dialog.getByRole("radio", { name, exact: true });
    check("with a colleague: the choice is there, on the whole company", await choice(T.org).getAttribute("aria-checked") === "true", await two.text());
    await two.shot(`${kind}-two`);
    await choice(T.private).click();
    check("and can be taken back", await until(async () => await choice(T.private).getAttribute("aria-checked") === "true"), await two.text());
    check("which is saved", await project.visibility() === "private");
    for (const w of [live, fresh, two]) await w.page.close();
  });

  await step(`${kind}, who may not publish, and links that do not open`, 8, async (check) => {
    const project = await c.project(kind, "company", "seen", "live"), slug = (await project.slug())!;
    const viewer = await share("viewer", project), whole = await viewer.page.content();
    check("who may only look has no link and no word of it", await viewer.top() === "", await viewer.text());
    check("nor does the page that came from the server have it", !viewer.source.includes(slug) && !whole.includes(slug), "the address is in the source");
    await viewer.shot(`${kind}-viewer`);
    const editor = await share("editor", project);
    check("an editor has the link that is there", (await editor.top()).includes(slug), await editor.text());
    const fresh = await share("editor", await c.project(kind, "company", "editor", "new"));
    check("and is told who can make one", await fresh.top() === T.manage && await fresh.fits(), await fresh.text());
    await fresh.shot(`${kind}-editor-new`);
    const empty = await share("boss", await c.project(kind, "company", "empty", "empty"));
    check("nothing written: says so, no button", await empty.top() === T.empty, await empty.text());
    await empty.shot(`${kind}-empty`);
    const expired = await share("boss", await c.project(kind, "company", "expired", "expired"));
    check("expired: not handed out", await expired.top() === `${T.expired} ${T.publish}`, await expired.text());
    await expired.shot(`${kind}-expired`);
    await expired.button(T.publish).click();
    check("its button leads to the publish window, where the day is", await until(async () => await expired.title() === T.window[kind] && await expired.dialog.locator("input[name=expiresAt]").count() === 1), await expired.title());
    const revoked = await share("boss", await c.project(kind, "company", "revoked", "revoked"));
    check("revoked: the way to publish again", await revoked.top() === `${T.makes} ${T.publish}`, await revoked.text());
    for (const w of [viewer, editor, fresh, empty, expired, revoked]) await w.page.close();
  });
}

await browser.close();
console.log(`checks (${part}): expected ${expected}, ran ${ran}, passed ${passed}`);
process.exit(ran === expected && passed === expected ? 0 : 1);
