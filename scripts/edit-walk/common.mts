// Temporary: what both parts of the walk of feat/page-edit share. Made-up people and pages; nothing leaves this machine.
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { deckPermissions, deckVersions, decks, generations, members, orgs, publications, users } from "../../apps/web/lib/db/schema";
import { translate, type Lang } from "../../apps/web/lib/i18n/core";
import { createPageVersion } from "../../apps/web/lib/publish";

/* eslint-disable @typescript-eslint/no-explicit-any */
export type { Lang };
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt");
export const SITE = "http://localhost:3000";
export const engine = process.argv[2] as "chromium" | "firefox" | "webkit";
export const browser = await web("playwright-core")[engine].launch();
export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const until = async (ok: () => Promise<boolean> | boolean, ms = 8_000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await ok()) return true; await wait(60); } return false; };

let ran = 0, passed = 0, broke = 0;
export const check = (what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${engine}: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 1600)); };
export const note = (s: string) => console.log(`note ${engine}: ${s}`);
export const step = async (name: string, run: () => Promise<void>) => { try { await run(); } catch (e) { broke++; console.log(`FAIL ${engine}: ${name} broke off`, String((e as Error).stack ?? e).slice(0, 900)); } };
export const finish = async () => { await browser.close(); console.log(`checks (${engine}): ran ${ran}, passed ${passed}, broke off ${broke}`); process.exit(ran === passed && !broke ? 0 : 1); };

export async function company(tag: string, lang: Lang) {
  const id = (w: string) => `${engine}-${tag}-${lang}-${w}`, NAMES = { ann: "Ann Li", bob: "Bob Wu", eve: "Eve Sun" };
  await db.insert(users).values(Object.entries(NAMES).map(([w, name]) => ({ id: id(w), email: `${id(w)}@example.com`, name, lang })));
  await db.insert(orgs).values({ id: id("org"), slug: id("org"), name: "Kaiyue", brand: { companyName: "Kaiyue" } as never });
  await db.insert(members).values(["ann", "bob", "eve"].map((w) => ({ orgId: id("org"), userId: id(w), role: w === "bob" ? "admin" as const : "rep" as const })));
  const project = async (what: string, title: string, html: string) => {
    const deckId = id(what);
    const read = async () => (await db.select().from(decks).where(eq(decks.id, deckId)))[0];
    await db.insert(decks).values({ id: deckId, orgId: id("org"), ownerId: id("ann"), kind: "page", title, lang, visibility: "private" });
    await createPageVersion(await read(), html, id("ann"), "first", null);
    await db.insert(deckPermissions).values([["bob", "edit"], ["eve", "view"]].map(([w, level]) => ({ deckId, principalKind: "user" as const, principalId: id(w), level: level as "edit" | "view" })));
    return {
      id: deckId, path: `/pages/${deckId}`,
      html: async () => (await db.select({ html: deckVersions.html }).from(decks).innerJoin(deckVersions, eq(deckVersions.id, decks.currentVersionId)).where(eq(decks.id, deckId)))[0].html,
      /** Bob saves the page from elsewhere. */
      other: async (next: string) => { const now = await read(); await createPageVersion(now, next, id("bob"), "bob", now.currentVersionId); },
      versions: async () => (await db.select({ version: deckVersions.version, note: deckVersions.note }).from(deckVersions).where(eq(deckVersions.deckId, deckId)).orderBy(deckVersions.version)).map((v) => `${v.version} ${v.note}`),
      asked: async () => (await db.select().from(generations).where(eq(generations.deckId, deckId))).length,
      slug: async () => (await db.select().from(publications).where(eq(publications.deckId, deckId)))[0]?.slug,
      hold: async (who: string | null) => { await db.update(decks).set({ lockedBy: who && id(who), lockedUntil: who ? new Date(Date.now() + 60_000) : null }).where(eq(decks.id, deckId)); },
    };
  };
  return { id, project };
}
export type Project = Awaited<ReturnType<Awaited<ReturnType<typeof company>>["project"]>>;

const PHONES = {
  chromium: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36",
  firefox: "Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0",
  webkit: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1",
};
/** A tab with the project's studio, as `who` has it. */
export async function studio(user: string, lang: Lang, project: Project, phone = false) {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, screen: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, locale: lang === "zh" ? "zh-CN" : "en-GB", timezoneId: "Asia/Shanghai",
    ...(engine === "chromium" ? { permissions: ["clipboard-read", "clipboard-write"] } : {}),
    ...(phone ? { userAgent: PHONES[engine], hasTouch: true, deviceScaleFactor: 2, ...(engine === "firefox" ? {} : { isMobile: true }) } : {}) });
  const session = await encode({ token: { sub: user }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" });
  await context.addCookies([["lang", lang], ["tz", "Asia/Shanghai"], ["authjs.session-token", session]].map(([name, value]) => ({ name, value, url: SITE })));
  const page = await context.newPage();
  page.setDefaultTimeout(6_000);
  const errors: string[] = [];
  const loops: string[] = [];
  page.on("pageerror", (e: any) => { if (/^ResizeObserver loop/.test(String(e))) { loops.push(String(e)); return; } if (!/_rsc=.*access control checks/.test(String(e))) errors.push(`${new Date().toISOString()} ${String(e)} | ${e?.name} | ${e?.message} | ${JSON.stringify(e)} | ${String(e?.stack).slice(0, 400)}`); });
  const t = (s: string, v?: any) => translate(lang, s, v);
  const inner = () => page.frames().find((f: any) => f.url().includes("/api/pages/doc/"));
  const load = async (go: () => Promise<unknown> = () => page.goto(SITE + project.path, { waitUntil: "load" })) => {
    await go();
    if (!await until(() => !!inner(), 20_000)) throw new Error("no preview");
    await inner().waitForLoadState("load");
    await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
    await wait(300);
  };
  /** Where the words stand on the screen. */
  const at = async (words: string) => {
    let box: any = null;
    await until(async () => { box = await inner()?.getByText(words, { exact: true }).first().boundingBox().catch(() => null); return !!box; });
    if (!box) throw new Error(`"${words}" is not in the preview`);
    return { x: box.x + Math.min(24, box.width / 2), y: box.y + box.height / 2, box };
  };
  const field = page.locator(`textarea[aria-label="${t("改这段字")}"]`), hovering = page.locator("[data-edit-words] > div.cursor-text").first();
  const point = async (words: string) => { const p = await at(words); await page.mouse.move(p.x - 3, p.y - 1); await page.mouse.move(p.x, p.y, { steps: 3 }); await hovering.waitFor(); return p; };
  const click = async (words: string) => { const p = await point(words); await page.mouse.down(); await wait(60); await page.mouse.up(); await field.waitFor(); return p; };
  const retype = async (text: string) => { await page.keyboard.press("ControlOrMeta+A"); await page.keyboard.type(text, { delay: 25 }); };
  /** Presses on an empty place of the page. */
  const beside = async () => { const f = await page.locator("iframe").first().boundingBox(); await page.mouse.click(f.x + f.width - 14, f.y + f.height - 14); };
  const settled = () => until(async () => !(await page.getByText(t("保存中…"), { exact: true }).count()));
  const shot = async (name: string) => {
    if (engine === "firefox") return;
    const data: Buffer = await page.screenshot({ type: "jpeg", quality: phone ? 50 : 55 });
    appendFileSync(`/tmp/shots-${engine}.txt`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${engine}-${lang}-${name} ${i} ${d}\n`).join(""));
  };
  const button = (name: string, inside: any = page) => inside.getByRole("button", { name: t(name), exact: true });
  const says = (words: string) => until(async () => (await page.evaluate(() => document.body.innerText)).includes(words));
  return { context, page, errors, loops, t, inner, load, at, field, hovering, point, click, retype, beside, settled, shot, button, says };
}
export type Studio = Awaited<ReturnType<typeof studio>>;
