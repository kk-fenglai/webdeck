// What a reader of a public link gets, before and after: the pages before its content, and the preview of the link.
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import * as browsers from "playwright-core";
import { db } from "../../apps/web/lib/db";
import { decks, deckTranslations, deckVersions, orgs, publicationLangs, publications, users } from "../../apps/web/lib/db/schema";
import { hashPassword } from "../../apps/web/lib/crypto";
import { createPageVersion, publishDeck } from "../../apps/web/lib/publish";

const side = process.env.SIDE!, after = side === "after", SITE = "http://localhost:3000", STAND_IN = /(?:Allpage|WebDeck) (?:用户|user)/;
let ran = 0, passed = 0;
const check = (name: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(ok ? "ok" : "FAIL", `${side} link: ${name}`, JSON.stringify(more)); };
/** What readers saw of each space before, and what it is called in the database. */
const SPACES = { none: ["Allpage 用户", {}, "Allpage 用户"], former: ["WebDeck user", {}, "Allpage user"], named: ["Kaiyue", {}, "Kaiyue"], public: ["后台", { companyName: "Kaiyue & Söhne" }, "Kaiyue &amp; Söhne"] } as const;
const GATES = { password: { passwordHash: await hashPassword("right-1234") }, email: { requireEmail: true }, expired: { expiresAt: new Date(0) }, revoked: { revokedAt: new Date() } };
await db.insert(users).values({ id: "sender", email: "sender@example.com" });
const slugs: Record<string, string> = {};
for (const [id, [name, brand]] of Object.entries(SPACES)) {
  const [org] = await db.insert(orgs).values({ id: `link-${id}`, slug: `link-${id}`, name, brand, settings: { personalOf: "sender" } }).returning();
  for (const kind of ["slides", "page"] as const) for (const [state, patch] of Object.entries({ ...GATES, open: {}, ...(kind === "slides" ? { old: {} } : {}) })) {
    const [deck] = await db.insert(decks).values({ orgId: org.id, ownerId: "sender", kind, title: "保温杯报价", lang: "zh-CN", customerName: "Müller", theme: "vault", markdown: kind === "page" ? "" : "# 保温杯报价\n\n四十五天内交货到德国。" }).returning();
    if (kind === "page") deck.currentVersionId = (await createPageVersion(deck, '<!DOCTYPE html><html lang="zh-CN"><head><title>保温杯报价</title></head><body>四十五天内交货到德国。</body></html>', "sender", "", null)).versionId;
    else await db.insert(deckTranslations).values({ deckId: deck.id, lang: "en", markdown: "# Bottles for your stores\n\nWe ship to Germany in 45 days." });
    const pub = await publishDeck(deck, org, "sender");
    if (Object.keys(patch).length) await db.update(publications).set(patch).where(eq(publications.id, pub.id));
    if (state === "old") {
      const then = (html: string) => html.replace(/(<meta (?:name|property)="(?:description|og:description|og:site_name)" content=")Allpage(?: 用户| user)?(?= ·|")/g, `$1${name}`);
      const [v] = await db.select().from(deckVersions).where(eq(deckVersions.id, pub.versionId));
      await db.update(deckVersions).set({ html: then(v.html) }).where(eq(deckVersions.id, v.id));
      for (const l of await db.select().from(publicationLangs).where(eq(publicationLangs.publicationId, pub.id))) await db.update(publicationLangs).set({ html: then(l.html) }).where(eq(publicationLangs.id, l.id));
    }
    slugs[`${id} ${kind} ${state}`] = pub.slug;
  }
}
const read = async (key: string, query = "") => (await fetch(`${SITE}/p/${slugs[key]}${query}`, { redirect: "manual" })).text();
for (const [id, [, , was]] of Object.entries(SPACES)) for (const kind of ["slides", "page"] as const) {
  const nameless = id === "none" || id === "former", from = nameless && after ? "Allpage" : was;
  for (const state of Object.keys(GATES)) {
    const html = await read(`${id} ${kind} ${state}`);
    check(`${id} ${kind} ${state} is headed ${from}`, html.includes(`<p class="org">${from}</p>`) && (!(nameless && after) || !STAND_IN.test(html)));
    if (state === "email") {
      const note = nameless && after ? ["邮箱只给发这份内容的人和他的团队，用于与您联系。", "Your email is shared only with the person who sent this page and their team, so they can follow up."] : [`邮箱仅提供给 ${was}，用于与您联系。`, `Your email is shared only with ${was} so they can follow up.`];
      check(`${id} ${kind} says who gets the address`, note.every((s) => html.includes(s)), note);
    }
    if (!nameless) console.log(`SAME ${id} ${kind} ${state} ${createHash("sha256").update(html).digest("hex")}`);
  }
  for (const state of kind === "slides" ? ["open", "old"] : ["open"]) for (const query of kind === "slides" ? ["", "?lang=en"] : [""]) {
    const html = await read(`${id} ${kind} ${state}`, query);
    const names = html.match(/<title>[^<]*<\/title>|<meta (?:name|property)="(?:description|og:[a-z_]+)" content="[^"]*">/g)!.filter((n) => !n.includes("og:url"));
    const text = `${from} · ${query ? "Slides for Müller" : "给 Müller 的幻灯片"}`;
    check(`${id} ${kind} ${state}${query}: preview`, (kind === "page" ? names.length === 1 : names.filter((n) => n.includes(`content="${text}"`)).length === 2 && names.some((n) => n.includes(`og:site_name" content="${from}"`))) && (!(nameless && after) || !STAND_IN.test(html)), names);
    if (!nameless) console.log(`SAME ${id} ${kind} ${state}${query} ${JSON.stringify(names)}`);
  }
}
const engines = after ? ["chromium", "firefox", "webkit"] as const : ["chromium"] as const;
for (const engine of engines) {
  const browser = await browsers[engine].launch();
  for (const state of ["email", "password", "expired"] as const) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, reducedMotion: "reduce" }), page = await context.newPage();
    await page.goto(`${SITE}/p/${slugs[`none slides ${state}`]}`, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready.then(() => {}));
    check(`${engine} ${state} is headed as it should be`, await page.locator(".org").innerText() === (after ? "Allpage" : "Allpage 用户"));
    check(`${engine} ${state} fits the window`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (engine === "chromium") (await page.screenshot({ type: "jpeg", quality: 80 })).toString("base64").match(/.{1,4000}/g)!.forEach((d, i) => console.log(`SHOT link-${state}-${side} ${i} ${d}`));
    await context.close();
  }
  // the slides come in the language the browser asks for
  if (after) for (const [locale, heading] of [["zh-CN", "保温杯报价"], ["en-US", "Bottles for your stores"]]) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale }), page = await context.newPage();
    const asked = page.waitForRequest((r) => r.method() === "GET" && r.url().includes("/p/")).then((r) => r.allHeaders()).then((h) => h["accept-language"] ?? null);
    await page.goto(`${SITE}/p/${slugs["none slides email"]}`);
    await page.fill("#gate-em", "buyer@example.com"); await page.click("button");
    const h1 = page.frameLocator("#wd-frame").locator("h1").first();
    await h1.waitFor();
    const got = await h1.innerText();
    check(`${engine} ${locale} an address opens the slides`, got.trim() === heading, { got, asked: await asked });
    await context.close();
  }
  await browser.close();
}
// 4 spaces: slides 4 gates, a note, 4 previews; pages 4 gates, a note, a preview. Then 6 a browser, and two more after.
const want = 4 * (9 + 6) + engines.length * 6 + (after ? engines.length * 2 : 0);
console.log(`links ${side}: expected ${want}, ran ${ran}, passed ${passed}`);
process.exit(ran === want && passed === want ? 0 : 1);
