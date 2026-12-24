// Temporary: fix/visit-beacon in real browsers, against a production build and a real PostgreSQL.
//   walk.mts chromium | firefox | webkit desktop | phone zh | en [slides | page]
// "Who viewed" is read from the studio's own panel. The times it is held against are taken in the reader's page, by a clock of the walk's own.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { hashPassword } from "../../apps/web/lib/crypto";
import { translate } from "../../apps/web/lib/i18n/core";
import { CHAT, company, PASSWORD, setPasswordHash, type Gate, type Kind, type Link } from "./seed.mts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt");
const SITE = process.env.SITE ?? "http://localhost:3000";
const [engine, view, lang, only] = process.argv.slice(2) as ["chromium" | "firefox" | "webkit", "desktop" | "phone", "zh" | "en", Kind?];
const part = `${engine}-${view}-${lang}`, phone = view === "phone";
const viewport = phone ? { width: 390, height: 844 } : { width: 1366, height: 900 };
const t = (zh: string, more?: Record<string, string | number>) => translate(lang, zh, more);

let expected = 0, ran = 0, passed = 0;
type Check = (what: string, ok: boolean, more?: unknown) => void;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (ok: () => Promise<boolean> | boolean, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await ok()) return true; await pause(100); } return false; };
/** `checks` parts of the walk; one that breaks off leaves its checks not run, which the count at the end shows. Steps of both kinds run at once, so each counts its own. */
const step = async (name: string, checks: number, run: (check: Check) => Promise<void>) => {
  expected += checks;
  let mine = 0;
  const check: Check = (what, ok, more = "") => { mine++; ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${part}: ${name}: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 900)); };
  try { await run(check); } catch (e) { console.log(`FAIL ${part}: ${name} broke off`, String((e as Error).stack ?? e).slice(0, 900)); }
  if (mine !== checks) console.log(`FAIL ${part}: ${name}: ${checks} checks expected, ${mine} ran`);
};

const lines = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
type Report = { at: number; slug: string; path: string; by: "before" | "site"; status: number; body: string };
const reports = (link: Link) => (lines(process.env.BEACONS!) as Report[]).filter((r) => r.slug === link.slug);
const mailsOf = (link: Link) => (lines(process.env.MAILS!) as { subject: string; text: string }[]).filter((m) => m.subject.endsWith(` · ${link.title}`));

const shot = async (name: string, page: any) => {
  const data: Buffer = await page.screenshot({ type: "jpeg", quality: 40 });
  appendFileSync(`${process.env.SHOTS}.${part}`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${part}-${name} ${i} ${d}\n`).join(""));
};

/** Runs in the page around the content: how long it has been read, from when it is ready, without the time it was away. */
const CLOCK = `if (window === top) { const c = window.walkClock = { from: null, away: 0, left: null }; const start = (e) => { c.from ??= performance.now(); c.first ??= e.type; };
  addEventListener("webdeck:ready", start); addEventListener("load", start);
  c.read = () => performance.now() - c.from - c.away; }`;
/** Another app comes to the front, and later the page again. A browser run by a program never hides its page, so the page is told as a browser tells it. */
const AWAY = `(away) => { const c = window.walkClock; if (away) c.left = performance.now(); else c.away += performance.now() - c.left;
  if (away) { Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }); }
  else { delete document.hidden; delete document.visibilityState; }
  document.dispatchEvent(new Event("visibilitychange", { bubbles: true })); }`;

/** A reader's device, or with `signedIn` a member of the company. */
async function device(browser: any, signedIn?: string) {
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Shanghai", locale: lang === "en" ? "en-GB" : "zh-CN", ...(phone ? { hasTouch: true, ...(engine === "firefox" ? {} : { isMobile: true }) } : {}) });
  await context.addInitScript(CLOCK);
  await context.route((u: URL) => u.hostname !== "localhost", (route: any) => (route.request().url().startsWith(CHAT) ? route.fulfill({ contentType: "text/html", body: "<h1>Chat</h1>" }) : route.abort()));
  const cookies = [["lang", lang], ["tz", "Asia/Shanghai"], ...(signedIn ? [["authjs.session-token", await encode({ token: { sub: signedIn }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" })]] : [])];
  if (signedIn) await context.addCookies(cookies.map(([name, value]) => ({ name, value, url: SITE })));
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const away = async (is: boolean) => { await page.evaluate(`(${AWAY})(${is})`); };
  const content = async () => (await (await page.waitForSelector("#wd-frame", { state: "attached" })).contentFrame())!;
  const ready = async () => {
    if (!await until(() => page.evaluate("!!(window.walkClock && window.walkClock.from)").catch(() => false))) throw new Error("the page did not get ready");
    await (await content()).waitForSelector("h1");
    console.log(`first ${part}: ${await page.evaluate("window.webdeck ? `slides at ${location.hash}: ${walkClock.first}` : `page: ${walkClock.first}`")}`);
  };
  const self = {
    context, page, away, ready,
    go: async (link: Link) => { const answer = await page.goto(`${SITE}/p/${link.slug}`, { waitUntil: "load", timeout: 60_000 }); return { status: answer.status() as number, headers: answer.headers() as Record<string, string> }; },
    enter: async (link: Link, email: string) => {
      const field = link.gate === "password" ? ["password", PASSWORD] : ["email", email];
      await page.locator(`input[name=${field[0]}]`).fill(field[1]);
      await Promise.all([page.waitForSelector("#wd-frame", { state: "attached" }), page.locator("button[type=submit]").click()]);
    },
    /** To the second slide, or the end of the page. */
    further: async (kind: Kind) => {
      const frame = await content();
      if (kind === "page") { await frame.evaluate("document.getElementById('end').scrollIntoView()"); return; }
      // just above the line the current slide is read from (40% down): at the top of a phone's screen these short slides end the page, on slide 3
      await frame.evaluate("scrollBy({ top: [...document.querySelectorAll('h2')].find((h) => h.textContent.trim() === 'Prices').closest('section').getBoundingClientRect().top - innerHeight * 0.3, behavior: 'instant' })");
      if (!await until(() => page.evaluate("window.webdeck && window.webdeck.index === 2"), 8_000)) throw new Error(`slide 2 was not reached: ${await page.evaluate("JSON.stringify(window.webdeck)")}`);
    },
    press: async () => {
      const opened = context.waitForEvent("page");
      await (await content()).locator(`a[href="${CHAT}"]`).click();
      const tab = await opened;
      await tab.waitForLoadState("load").catch(() => {});
      const at = tab.url();
      await tab.close();
      return at as string;
    },
    /** Milliseconds read so far. */
    read: () => page.evaluate("window.walkClock.read()") as Promise<number>,
    leave: async () => { const read = await self.read(); await page.goto("about:blank"); return read; },
    again: async () => { const read = await self.read(); await page.reload({ waitUntil: "load" }); await ready(); return read; },
  };
  return self;
}
type Device = Awaited<ReturnType<typeof device>>;

/** The studio's "Who viewed" of a link, as the company's own member sees it. */
async function whoViewed(member: Device, link: Link, name?: string) {
  const { page } = member;
  await page.goto(SITE + link.panel, { waitUntil: "load", timeout: 60_000 });
  await page.waitForLoadState("networkidle").catch(() => {});
  if (phone) await page.locator("header").getByRole("button", { name: t("工具"), exact: true }).click();
  const some = page.locator("div.text-xs.text-muted", { hasText: new RegExp(`^${t("打开次数")}$`) }).first(), none = page.getByText(t("还没有人打开过"), { exact: true }).first();
  if (!await until(async () => await some.isVisible() || await none.isVisible())) throw new Error(`no panel: ${(await page.locator("body").innerText()).slice(0, 600)}`);
  await page.waitForTimeout(400); // the drawer slides in
  if (name) await shot(name, page);
  const seen = await page.evaluate(`((labels) => {
    const text = (e) => (e ? e.textContent.trim() : "");
    const stat = (label) => { const e = [...document.querySelectorAll("div.text-xs.text-muted")].find((d) => text(d) === label); return e ? [text(e.previousElementSibling), text(e.nextElementSibling)] : ["", ""]; };
    const items = (label) => { const h = [...document.querySelectorAll("section > div.label")].find((d) => text(d) === label); return h ? [...h.parentElement.querySelectorAll("li")] : []; };
    return { opens: stat(labels.opens), clicks: stat(labels.clicks), scroll: stat(labels.scroll)[0], visits: items(labels.visits).map((li) => ({ time: text(li.querySelector("span.font-semibold")), text: li.innerText })), alerts: items(labels.alerts).map((li) => text(li.firstElementChild)) };
  })(${JSON.stringify({ opens: t("打开次数"), clicks: t("按钮点击"), scroll: t("最深滚动"), visits: t("时间线"), alerts: t("提醒记录") })})`) as { opens: string[]; clicks: string[]; scroll: string; visits: { time: string; text: string }[]; alerts: string[] };
  const seconds = (time: string) => { const n = (time.match(/\d+/g) ?? []).map(Number); return time.startsWith("<") ? 0 : n.length === 2 ? n[0] * 60 + n[1] : n[0]; };
  return { opens: Number(seen.opens[0] || 0), devices: seen.opens[1], clicks: Number(seen.clicks[0] || 0), buttons: seen.clicks[1], scroll: seen.scroll, visits: seen.visits.map((v) => ({ ...v, seconds: seconds(v.time) })), alerts: seen.alerts };
}
/** The panel once it says what is awaited and no alert is being sent, or as it is after ten seconds. */
async function panelWhen(member: Device, link: Link, ok: (p: Awaited<ReturnType<typeof whoViewed>>) => boolean, name: string) {
  let p = await whoViewed(member, link);
  for (const end = Date.now() + 10_000; !(ok(p) && !p.alerts.some((a) => a.includes("not finished"))) && Date.now() < end;) { await pause(500); p = await whoViewed(member, link); }
  return await whoViewed(member, link, name);
}
/** Whether the panel's times, newest first, are those that were read. It shows whole seconds, and leaving a page takes a moment. */
const TOLERANCE = 2.5;
const timesAre = (visits: { seconds: number }[], read: number[]) => visits.length === read.length && visits.every((v, i) => Math.abs(v.seconds - read[i] / 1000) <= TOLERANCE);
const devicesAre = (link: Link, said: string, n: number) => link.kind === "page" || said === t("{n} 台设备", { n });
const FIRST = { slides: "首次打开了你的幻灯片", page: "首次打开了你的页面" }, ELSEWHERE = 6_000;

/** One reader: opens the link, reads, presses the button, reloads, goes to another app, comes back and leaves. */
async function reader(browser: any, member: Device, link: Link) {
  const { kind, gate } = link, slides = kind === "slides", email = `buyer-${part}@example.com`;
  await step(`${kind}, ${gate}`, gate === "open" ? 8 : 10, async (check) => {
    const d = await device(browser), first = await d.go(link);
    if (gate !== "open") {
      check("the link asks first", first.status === 401 && await d.page.locator(`input[name=${gate}]`).isVisible(), first.status);
      if (engine === "chromium") await shot(`${kind}-${gate}-asks`, d.page);
      check("and nobody has opened it yet", (await whoViewed(member, link)).opens === 0 && !reports(link).length, reports(link));
      await d.enter(link, email);
    }
    await d.ready();
    if (engine === "chromium") await shot(`${kind}-${gate}-page`, d.page);
    await pause(2_500);
    await d.further(kind);
    await pause(1_500);
    const chat = await d.press();
    check("the button opens the chat", chat.startsWith(CHAT), chat);
    await until(() => reports(link).length > 0);
    const during = await panelWhen(member, link, (p) => p.opens === 1 && (!slides || p.clicks === 1), `${kind}-${gate}-during`);
    check("while they read: opened once, by one device", during.opens === 1 && during.visits.length === 1 && devicesAre(link, during.devices, 1), during);

    // each stretch is longer than TOLERANCE, so that one that is lost shows in the time
    const one = await d.again();
    await pause(3_500);
    await d.away(true);
    await pause(ELSEWHERE);
    await d.away(false);
    await pause(3_500);
    const two = await d.leave();
    await until(() => reports(link).filter((r) => r.body.includes('"t":"close"')).length === 2);
    const after = await panelWhen(member, link, (p) => p.opens === 2 && timesAre(p.visits, [two, one]), `${kind}-${gate}-after`);
    check("after a reload and a while in another app: opened twice, by one device", after.opens === 2 && after.visits.length === 2 && devicesAre(link, after.devices, 1), after);
    check("the times are those they read, without the time away", timesAre(after.visits, [two, one]), [after.visits, two, one]);
    check(slides ? "one press of the button, by its name" : "they saw the end of the page", slides ? after.clicks === 1 && after.buttons === `${t("WhatsApp 聊天")} 1` : /^(9\d|100)%$/.test(after.scroll), [after.clicks, after.buttons, after.scroll]);
    check(gate === "email" ? "both visits carry the email they gave" : "no visit carries an email", after.visits.every((v) => (gate === "email" ? v.text.includes(email) : !v.text.includes("@"))), after.visits);
    const mails = mailsOf(link), subjects = mails.map((m) => m.subject.split(" · ")[0]);
    const alerts = slides ? [`${t("首次打开")} · email`, `${t("按钮点击")} · email`, `${t("再次打开")} · - · ${t("已合并")}`].sort() : [];
    check("the company got one alert of the opening and one of the button, none of the reload", JSON.stringify(subjects) === JSON.stringify([`有人${FIRST[kind]}`, ...(slides ? ["有人点击了「WhatsApp 聊天」"] : [])]) && JSON.stringify([...after.alerts].sort()) === JSON.stringify(alerts) && mails.every((m) => m.text.includes(email) === (gate === "email")), [mails, after.alerts]);
    const sent = reports(link), brief = sent.map((r) => [r.status, r.body.length, r.path === `/p/${link.slug}/visit`, r.by, (r.body.match(/"t":"\w+"/g) ?? []).map((e) => e.slice(5, -1)).join(" ")]);
    console.log(`reports ${part}: ${kind}, ${gate}: ${JSON.stringify(brief)}`);
    check("every report went to the link's own address and was taken, and none names an email or a password", sent.length >= 4 && sent.every((r) => r.path === `/p/${link.slug}/visit` && r.by === "site" && r.status === 200 && !r.body.includes("@") && !r.body.includes(PASSWORD)), brief);
    await d.context.close();
  });
}

/** The password changes while someone reads. Its own link, so that no other count is touched. */
async function otherPassword(browser: any, member: Device, link: Link) {
  await step(`${link.kind}, another password`, 3, async (check) => {
    const d = await device(browser);
    await d.go(link);
    await d.enter(link, "");
    await d.ready();
    await until(() => reports(link).length > 0);
    const before = await panelWhen(member, link, (p) => p.opens === 1, `${link.kind}-new-password-before`), had = reports(link).length;
    await setPasswordHash(link, await hashPassword("another-one"));
    await d.further(link.kind);
    await pause(2_000);
    await d.leave();
    await until(() => reports(link).length > had);
    await pause(500);
    const more = reports(link).slice(had);
    check("what is reported after it is refused", more.length > 0 && more.every((r) => r.status === 401), more);
    const after = await whoViewed(member, link);
    check("what was recorded before it stays", before.opens === 1 && JSON.stringify(after) === JSON.stringify(before), [before, after]);
    check("opening the link again asks for the new one", (await d.go(link)).status === 401);
    await d.context.close();
  });
}

/** A member of the company opens the link. */
async function colleague(member: Device, link: Link) {
  await step(`${link.kind}, a member of the company`, 2, async (check) => {
    const answer = await member.go(link);
    await member.ready();
    await member.further(link.kind);
    await pause(5_000);
    await member.leave();
    await pause(1_000);
    check("their page reports nothing", answer.status === 200 && reports(link).length === 0, [answer.status, reports(link)]);
    const p = await whoViewed(member, link);
    check("nobody has opened the link", p.opens === 0 && !p.visits.length && !mailsOf(link).length, [p, mailsOf(link)]);
  });
}

/** Pages opened before the release and still open after it. */
async function openBefore(browser: any, member: Device, link: Link) {
  await step(`${link.kind}, opened before the release`, 8, async (check) => {
    const d = await device(browser), answer = await d.go(link), script = await d.page.evaluate("document.querySelector('script[data-webdeck-tracker]').textContent") as string;
    await d.ready();
    check("the page and its script are the old release's", answer.headers["x-walk-release"] === "before" && script.includes('"endpoint":"/api/t"') && /sid=rid\(\)/.test(script) && !script.includes("/visit"), [answer.headers, script.slice(0, 200)]);
    await until(() => reports(link).length > 0);
    const before = await panelWhen(member, link, (p) => p.opens === 1, `${link.kind}-before-release`);
    check("the old release recorded one visit", before.opens === 1 && reports(link).every((r) => r.by === "before" && r.path === "/api/t" && r.status === 200), [before, reports(link)]);

    const late = await device(browser);
    await late.go(link);
    await fetch(`${SITE}/walk/release/${link.slug}`, { method: "POST" });
    const had = reports(link).length;
    await late.ready();
    await late.leave();
    await until(() => reports(link).length > had);
    await pause(300);
    const theirs = reports(link).slice(had).filter((r) => r.status !== 200);
    check("a page whose first report comes after the release starts no visit", theirs.length > 0 && theirs.every((r) => r.by === "site" && r.path === "/api/t" && r.status === 403) && (await whoViewed(member, link)).opens === 1, reports(link).slice(had));

    const sent = reports(link).length;
    await d.further(link.kind);
    await pause(1_500);
    await d.press();
    await d.away(true);
    await pause(ELSEWHERE);
    await d.away(false);
    await pause(1_500);
    const one = await d.again();
    await until(() => reports(link).slice(sent).some((r) => r.path === "/api/t" && r.body.includes('"t":"close"')));
    const rest = reports(link).slice(sent).filter((r) => r.path === "/api/t");
    check("the page left open goes on reporting to the old address, and the site takes it", rest.length >= 2 && rest.every((r) => r.by === "site" && r.status === 200), rest);
    const first = d.page.locator("script[data-webdeck-tracker]");
    check("reloaded, it is the new page", (await first.textContent()).includes(`/p/${link.slug}/visit`));
    await pause(1_500);
    const two = await d.leave();
    await until(() => reports(link).some((r) => r.path.endsWith("/visit") && r.body.includes('"t":"close"')));
    const after = await panelWhen(member, link, (p) => p.opens === 2 && p.visits[1].seconds >= one / 1000 - TOLERANCE, `${link.kind}-after-release`);
    // the old script counts the last stretch twice when the page goes, so its visit may show more than was read, up to double
    const [newer, older] = after.visits.map((v) => v.seconds);
    check("its time went on in the visit it had, and the reload is one more, by the same device", after.opens === 2 && devicesAre(link, after.devices, 1) && Math.abs(newer - two / 1000) <= TOLERANCE && older >= one / 1000 - TOLERANCE && older <= 2 * one / 1000 + TOLERANCE, [after, two, one]);
    check(link.kind === "slides" ? "the button pressed after the release counts once" : "how far they read counts", link.kind === "slides" ? after.clicks === 1 : /^(9\d|100)%$/.test(after.scroll), [after.clicks, after.scroll]);
    check("one alert of the opening, and of the button", mailsOf(link).length === (link.kind === "slides" ? 2 : 1), mailsOf(link));
    await late.context.close();
    await d.context.close();
  });
}

const browser = await web("playwright-core")[engine].launch({ executablePath: process.env.BROWSER || undefined });
const c = await company(part, lang);
await Promise.all((["slides", "page"] as const).filter((kind) => !only || kind === only).map(async (kind) => {
  const member = await device(browser, c.owner);
  for (const gate of ["open", "password", "email"] as Gate[]) await reader(browser, member, await c.link(kind, gate));
  if (engine === "chromium") {
    await otherPassword(browser, member, await c.link(kind, "password", `${kind}-new-password`));
    await colleague(member, await c.link(kind, "open", `${kind}-member`));
    await openBefore(browser, member, await c.link(kind, "open", `${kind}-before`));
  }
}));
await browser.close();
console.log(`checks (${part}): expected ${expected}, ran ${ran}, passed ${passed}`);
process.exit(ran === expected && passed === expected ? 0 : 1);
