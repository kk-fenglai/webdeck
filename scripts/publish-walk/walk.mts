// Temporary: fix/publish-update in real browsers, against a production build and a real PostgreSQL.
//   walk.mts chromium | firefox | webkit desktop | phone zh | en
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { space, type Kind, type State } from "./seed.mts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt");
const SITE = process.env.SITE ?? "http://localhost:3000";
const [engine, view, lang] = process.argv.slice(2) as ["chromium" | "firefox" | "webkit", "desktop" | "phone", "zh" | "en"];
const part = `${engine}-${view}-${lang}`, phone = view === "phone";
const T = {
  zh: { publish: "发布", update: "发布更新", settings: "发布设置", old: "客户看到的还是旧的。", done: "已发布第 2 版", more: "更多设置", unsaved: "还没保存", save: "保存设置", saved: "已保存。", want: "设置访问密码", anyone: "拿到链接的人都能打开", guarded: "需要密码才能打开 · 有效期至 2027/1/31", needs: "需要密码才能打开", revoke: "撤回链接", revoked: "链接已撤回" },
  en: { publish: "Publish", update: "Publish update", settings: "Link settings", old: "Readers still see the old version.", done: "Published v2", more: "More settings", unsaved: "Not saved yet", save: "Save settings", saved: "Saved.", want: "Require a password", anyone: "Anyone with the link can open it", guarded: "Opening it needs the password · expires on 31 Jan 2027", needs: "Opening it needs the password", revoke: "Revoke link", revoked: "Link revoked" },
}[lang];

let expected = 0, ran = 0, passed = 0;
type Check = (what: string, ok: boolean, more?: unknown) => void;
const until = async (ok: () => Promise<boolean> | boolean, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await ok()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
const step = async (name: string, checks: number, run: (check: Check) => Promise<void>) => {
  expected += checks;
  let mine = 0;
  const check: Check = (what, ok, more = "") => { mine++; ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${part}: ${name}: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 900)); };
  try { await run(check); } catch (e) { console.log(`FAIL ${part}: ${name} broke off`, String((e as Error).stack ?? e).slice(0, 900)); }
  if (mine !== checks) console.log(`FAIL ${part}: ${name}: ${checks} checks expected, ${mine} ran`);
};

const browser = await web("playwright-core")[engine].launch();
const s = await space(part, lang);
const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, timezoneId: "Asia/Shanghai", locale: lang === "en" ? "en-GB" : "zh-CN", ...(phone ? { hasTouch: true, ...(engine === "firefox" ? {} : { isMobile: true }) } : {}) });
const cookies = [["lang", lang], ["tz", "Asia/Shanghai"], ["authjs.session-token", await encode({ token: { sub: s.id("boss") }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" })]];
await context.addCookies(cookies.map(([name, value]) => ({ name, value, url: SITE })));

async function open(kind: Kind, state: State, what = "") {
  const project = await s.project(kind, state, what), page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.on("dialog", (d: any) => d.accept());
  await page.goto(SITE + project.path, { waitUntil: "load", timeout: 60_000 });
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  const dialog = page.locator("dialog[open]"), bar = (name: string) => page.locator("header").getByRole("button", { name, exact: true });
  const button = (name: string) => dialog.getByRole("button", { name, exact: true });
  const text = async () => (await dialog.innerText() as string).replace(/\s+/g, " ");
  /** Whether all of it is in the part of the window that shows, without scrolling. */
  const inSight = async (l: any) => { if (!(await l.count())) return false; const b = await l.first().boundingBox(), d = await dialog.boundingBox(); return !!b && !!d && b.y >= d.y + 52 && b.y + b.height <= d.y + d.height + 1 && b.y + b.height <= (phone ? 844 : 900); };
  const said = (words: string) => dialog.getByText(words).first();
  const fits = () => page.evaluate(() => { const d = document.querySelector("dialog[open]")!; return document.documentElement.scrollWidth <= innerWidth + 1 && [...d.querySelectorAll("*")].every((e) => e.getBoundingClientRect().right <= d.getBoundingClientRect().right + 1); }) as Promise<boolean>;
  const shot = async (name: string) => { const data: Buffer = await page.screenshot({ type: "jpeg", quality: 45 }); appendFileSync(`${process.env.SHOTS}.${part}`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${part}-${kind}-${name} ${i} ${d}\n`).join("")); };
  const press = async (name: string) => { await bar(name).click(); await dialog.waitFor(); await page.waitForTimeout(300); };
  return { ...project, page, dialog, bar, button, text, inSight, said, fits, shot, press };
}
const dark = (l: any) => l.evaluate((e: Element) => getComputedStyle(e).backgroundColor === "rgb(13, 13, 13)") as Promise<boolean>;
/** What a reader gets: slides are in the document itself, a free page in the document that it frames. */
const readers = async (slug: string) => {
  const outer = await (await fetch(`${SITE}/p/${slug}`)).text(), src = outer.match(/<iframe id="wd-frame"[^>]* src="([^"]+)"/)?.[1];
  return src ? (await fetch(new URL(src.replaceAll("&amp;", "&"), SITE))).text() : outer;
};
const has = async (slug: string, now: string, not: string) => { const html = await readers(slug); return html.includes(now) && !html.includes(not); };

for (const kind of ["slides", "page"] as Kind[]) {
  await step(`${kind}, changed since`, 8, async (check) => {
    const w = await open(kind, "changed"), { slug } = await w.pub();
    check("the button above says so, in black", await w.bar(T.update).count() === 1 && await dark(w.bar(T.update)));
    await w.press(T.update);
    check("the window begins with it, and its one button is in sight", await w.inSight(w.said(T.old)) && await w.inSight(w.button(T.update)) && await w.button(T.update).count() === 1, await w.text());
    check("the whole window fits without scrolling", await w.fits() && await w.inSight(w.dialog.locator("summary")), await w.text());
    await w.shot("changed");
    check("before: readers have the old one", await has(slug, "First", "Second"));
    await w.button(T.update).click();
    check("the answer is in sight", await until(() => w.inSight(w.said(T.done))), await w.text());
    check("readers have the new one", await has(slug, "Second", "First"));
    check("nothing is left to update", await w.button(T.update).count() === 0 && !(await w.text()).includes(T.old), await w.text());
    check("the button above is white again", await until(async () => await w.page.locator(`header button[aria-label="${T.settings}"]`).count() === 1) && !(await dark(w.page.locator(`header button[aria-label="${T.settings}"]`))));
    await w.shot("updated");
    await w.page.close();
  });

  await step(`${kind}, in the middle of the settings`, 9, async (check) => {
    const w = await open(kind, "changed", "half");
    await w.press(T.update);
    check("the settings are folded away", !(await w.dialog.locator("[data-pw-toggle]").isVisible()));
    await w.dialog.locator("summary").click();
    await w.dialog.locator("[data-pw-toggle]").check();
    await w.dialog.locator("input[name=password]").fill("half-typ");
    check("they say that they are not saved", (await w.dialog.locator("summary").innerText()).includes(T.unsaved), await w.text());
    const label = await w.dialog.locator("summary .pill").boundingBox(), revoke = await w.button(T.revoke).boundingBox();
    check("that label keeps clear of the button beside it", !!label && !!revoke && (label.x + label.width + 4 <= revoke.x || label.y >= revoke.y + revoke.height), { label, revoke });
    await w.shot("half");
    await w.button(T.update).scrollIntoViewIfNeeded();
    await w.button(T.update).click();
    check("the answer to the update is in sight", await until(() => w.inSight(w.said(T.done))), await w.text());
    const p = await w.pub();
    check("no password was set, and what was typed is still there", p.passwordHash === null && p.version === 2 && await w.dialog.locator("input[name=password]").inputValue() === "half-typ" && (await w.dialog.locator("summary").innerText()).includes(T.unsaved), p.version);
    await w.change("Third");
    await w.button(T.save).scrollIntoViewIfNeeded();
    await w.button(T.save).click();
    check("the answer to saving is in sight", await until(() => w.inSight(w.said(T.saved))), await w.text());
    await w.shot("saved");
    const after = await w.pub();
    check("the password is set and nothing was published", !!after.passwordHash && after.version === 2, after.version);
    check("the line under the link says so", await until(async () => (await w.text()).includes(T.needs) && !(await w.text()).includes(T.anyone)), await w.text());
    check("what changed meanwhile is still to be published", await until(async () => await w.button(T.update).count() === 1 && await w.page.locator(`header button[aria-label="${T.update}"]`).count() === 1), await w.text());
    await w.shot("after");
    await w.page.close();
  });

  await step(`${kind}, password and expiry, then revoked`, 5, async (check) => {
    const w = await open(kind, "guarded");
    await w.press(T.settings);
    check("seen without opening the settings", await w.inSight(w.said(T.guarded)) && await w.fits(), await w.text());
    await w.shot("guarded");
    await w.dialog.locator("summary").click();
    await w.page.waitForTimeout(300);
    check("unfolded it fits too", await w.fits());
    await w.shot("unfolded");
    await w.button(T.revoke).scrollIntoViewIfNeeded();
    await w.button(T.revoke).click();
    check("that it is revoked is in sight", await until(() => w.inSight(w.said(T.revoked))), await w.text());
    await w.shot("revoked");
    check("and it is", !!(await w.pub()).revokedAt);
    check("the way to publish again is in sight", await w.inSight(w.button(T.publish)), await w.text());
    await w.page.close();
  });

  await step(`${kind}, not published yet`, 6, async (check) => {
    const w = await open(kind, "new");
    check("the button above is black", await dark(w.bar(T.publish)));
    await w.press(T.publish);
    check("Publish is in sight", await w.inSight(w.button(T.publish)) && await w.inSight(w.said(T.anyone)) && await w.fits(), await w.text());
    await w.shot("new");
    await w.dialog.locator("summary").click();
    await w.dialog.locator("[data-pw-toggle]").check();
    await w.dialog.locator("summary").click();
    check("folded again, with the password left empty", !(await w.dialog.locator("input[name=password]").isVisible()));
    await w.button(T.publish).click();
    await w.page.waitForTimeout(800);
    check("nothing is published, and the field that is missing opens", !(await w.pub()) && await w.dialog.locator("input[name=password]").isVisible(), await w.text());
    await w.dialog.locator("input[name=password]").fill("a-made-up-one");
    check("the line beside the button follows", (await w.text()).includes(T.needs));
    await w.button(T.publish).click();
    check("published with the password", await until(async () => !!(await w.pub())?.passwordHash) && await until(async () => (await w.text()).includes(T.revoke)), await w.text());
    await w.shot("published");
    await w.page.close();
  });
}

await browser.close();
console.log(`checks (${part}): expected ${expected}, ran ${ran}, passed ${passed}`);
process.exit(ran === expected && passed === expected ? 0 : 1);
