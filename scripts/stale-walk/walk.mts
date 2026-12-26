import { encode } from "next-auth/jwt";
import * as playwright from "playwright-core";
import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db";
import { decks, deckValues, publications } from "../../apps/web/lib/db/schema";
import { CHANGED, FIRST, priceIs } from "./texts.mts";

const side = process.env.SIDE!, engine = process.argv[2] as "chromium" | "firefox" | "webkit";
const SITE = "http://localhost:3000", COOKIE = "authjs.session-token", CHECKS = 20, WINDOWS = 4;
/** What has to go wrong on the version before the fix, and nothing else. */
const WRONG_BEFORE = [
  "every translation is marked after the original changed", "the publish window names the languages that stay", "the publish window names the language that does not go live",
  "a language that stays shows its page from before", "a language not translated again does not go live", "the button to push is there after translating again", "the push names the languages left out",
  "the language translated again is up to date", "the others still show their page from before", "changed back, only the one made from the other text is marked",
];
const failed: string[] = []; let ran = 0;
const token = await encode({ token: { sub: "a", sessionVersion: 0 }, secret: process.env.AUTH_SECRET!, salt: COOKIE });
// Firefox offers what was typed before, and that takes a press now and then
const browser = await playwright[engine].launch(engine === "firefox" ? { firefoxUserPrefs: { "browser.formfill.enable": false } } : {});

for (const l of ["zh", "en"] as const) for (const view of ["desktop", "phone"] as const) {
  const zh = l === "zh", phone = view === "phone", L = (a: string, b: string) => (zh ? a : b), c = `${l}-${view}`, id = `${engine}-${c}`;
  const check = (name: string, ok: boolean, more: unknown = "") => { ran++; if (!ok) failed.push(name); console.log(ok ? "ok" : "red", `${side} ${engine} ${c}: ${name}`, ok ? "" : JSON.stringify(more)?.slice(0, 700)); };
  const look = { viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 900 }, deviceScaleFactor: phone ? 2 : 1, hasTouch: phone, ...(engine === "firefox" ? {} : { isMobile: phone }), locale: zh ? "zh-CN" : "en-US", reducedMotion: "reduce" as const };
  const ctx = await browser.newContext(look);
  await ctx.addCookies([[COOKIE, token], ["lang", l], ["tz", "Europe/Berlin"]].map(([name, value]) => ({ name, value, url: SITE })));
  const page = await ctx.newPage(); page.setDefaultTimeout(30_000);
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  // the customer has a browser of their own and no account
  const customer = await browser.newContext(look);
  const shot = async (name: string, of = page) => {
    await of.waitForTimeout(300);
    const jpg = await of.screenshot({ type: "jpeg", quality: 75 });
    console.log(jpg.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${name}-${c}-${engine}-${side} ${i} ${d}`).join("\n"));
  };
  const box = page.locator("dialog[open]");
  // WebKit calls a request an error when the page is left before it is answered
  let asked = 0; page.on("request", () => { asked++; }); for (const end of ["requestfinished", "requestfailed"] as const) page.on(end, () => { asked--; });
  const open = async (tab: string) => { for (let i = 0; asked > 0 && i < 50; i++) await page.waitForTimeout(100); await page.goto(`${SITE}/slides/${id}?tab=${tab}`, { waitUntil: "load" }); await box.waitFor(); await page.waitForTimeout(1000); };
  const fits = () => page.evaluate(() => { const d = document.querySelector("dialog[open]")!; return document.documentElement.scrollWidth <= innerWidth && [d, ...d.querySelectorAll("*")].every((e) => { const r = e.getBoundingClientRect(); return r.width === 0 || getComputedStyle(e).position === "absolute" || (r.left >= -1 && r.right <= innerWidth + 1); }); });
  const pills = () => box.locator("li span.pill", { hasText: L("需要同步翻译", "Needs re-translating") });
  const push = () => box.getByRole("button", { name: L("把语言版本同步到线上链接", "Push language versions to the live link"), exact: true });
  const note = (text: string) => box.getByText(text, { exact: true });
  const names = (...all: string[]) => all.join(L("、", ", "));
  const NEW = L("报价新", "The new offer"), OLD = L("报价甲", "The first offer");
  let slug = "";
  /** The first slide as the customer gets it in this language. */
  const reads = async (lang: string) => {
    const p = await customer.newPage(); p.setDefaultTimeout(30_000); p.on("pageerror", (e) => errors.push(e.message));
    await p.goto(`${SITE}/p/${slug}?lang=${lang}`, { waitUntil: "load" });
    const frame = p.frameLocator("iframe"); await frame.locator("h1").waitFor();
    const said = (await frame.locator("section").first().innerText()).replace(/\s+/g, " ");
    const price = said.match(/(?:单价|price) ?\D*(\d)(?:\.00)?/i)?.[1] ?? "none";
    if (lang === "de") await shot(`customer-${price}`, p);
    await p.close();
    return { said, is: (head: string, n: number) => said.includes(head) && price === String(n) };
  };
  const put = (markdown: string, price: number) => Promise.all([db.update(decks).set({ markdown }).where(eq(decks.id, id)), db.update(deckValues).set({ data: priceIs(price) }).where(eq(deckValues.deckId, id))]);
  try {
    slug = (await db.select().from(publications).where(eq(publications.deckId, id)))[0].slug;
    await open("languages");
    check("nothing is marked at first", (await pills().count()) === 0);
    check("a new language can be pushed", (await push().count()) === 1);

    await put(CHANGED[l], 3);
    await open("languages");
    check("every translation is marked after the original changed", (await pills().count()) === 7, await pills().count());
    check("the language made from the live original can still be pushed", (await push().count()) === 1, await push().count());
    check("the languages window fits", await fits());
    await shot("languages-old");

    await open("publish");
    const kept = note(L(`${names("Deutsch", "Español", "Français", "日本語", "Português", "Русский")} 的译文还是旧的，客户会继续看到上次发布的那一页，文字和数字都不会变，里面可能有你后来删掉的内容。可以先到「多语言」重新翻译。`,
      `Out-of-date translations: ${names("Deutsch", "Español", "Français", "日本語", "Português", "Русский")}. Buyers will keep seeing the page as it was last published, with the old text and numbers. It may include content you have deleted since. You can translate them again under Languages first.`));
    const off = note(L("العربية 的译文是旧的，这次不会上线。请先到「多语言」重新翻译。", "Out-of-date translations: العربية. They will not go live this time. Translate them again under Languages first."));
    check("the publish window names the languages that stay", (await kept.count()) === 1);
    check("the publish window names the language that does not go live", (await off.count()) === 1);
    check("the publish window fits", await fits());
    const button = box.getByRole("button", { name: L("发布更新", "Publish update"), exact: true });
    await button.scrollIntoViewIfNeeded();
    await shot("publish");
    await button.click();
    await page.waitForURL(/published=1/);

    const [main, de, ar] = [await reads(L("zh-CN", "en")), await reads("de"), await reads("ar")];
    check("the original shows the new text and number", main.is(NEW, 3), main.said);
    check("a language that stays shows its page from before", de.is(OLD, 2), de.said);
    check("a language not translated again does not go live", !ar.said.includes("AR "), ar.said);

    await open("languages");
    check("still nothing to push", (await push().count()) === 0, await push().count());
    await box.locator("li", { hasText: "Deutsch" }).getByRole("button", { name: L("重新翻译", "Re-translate"), exact: true }).click();
    await note(L("已生成 Deutsch 版本。", "Deutsch version generated.")).waitFor();
    await page.waitForTimeout(1000);
    const there = (await push().count()) === 1;
    check("the button to push is there after translating again", there);
    check("the one translated again is not marked", (await box.locator("li", { hasText: "Deutsch" }).locator("span.pill", { hasText: L("需要同步翻译", "Needs re-translating") }).count()) === 0);
    if (there) await push().scrollIntoViewIfNeeded();
    await shot("retranslated");
    if (there) { await push().click(); await page.waitForURL(/done=published/); }
    const left = names("العربية", "Español", "Français", "日本語", "Português", "Русский");
    const said = note(L(`对得上的语言版本已同步到线上链接。${left} 的译文和线上的原文对不上，没有同步，线上没有变。`, `The matching language versions are now on the live link. Not updated, because they don't match the live original: ${left}. Nothing changed for them.`));
    if (there) await said.waitFor({ timeout: 10_000 }).catch(() => {});
    check("the push names the languages left out", (await said.count()) === 1);
    check("the window after the push fits", await fits());
    await box.evaluate((d) => d.querySelectorAll("*").forEach((e) => { e.scrollTop = 0; }));
    await shot("pushed");
    const [again, fr] = [await reads("de"), await reads("fr")];
    check("the language translated again is up to date", again.is(`DE ${NEW}`, 3), again.said);
    check("the others still show their page from before", fr.is(OLD, 2), fr.said);

    await put(FIRST[l], 3);
    await open("languages");
    check("changed back, only the one made from the other text is marked", (await pills().count()) === 1 && (await box.locator("li", { hasText: "Deutsch" }).locator("span.pill", { hasText: L("需要同步翻译", "Needs re-translating") }).count()) === 1, await pills().count());
  } catch (e) { console.log(`broke off ${engine} ${c}`, String(e).slice(0, 900)); await shot("broke"); }
  check("no error on the page", errors.length === 0, errors);
  await customer.close(); await ctx.close();
}
await browser.close();
const want = side === "after" ? [] : WRONG_BEFORE, names = [...new Set(failed)].sort();
const right = ran === CHECKS * WINDOWS && JSON.stringify(names) === JSON.stringify([...want].sort());
console.log(`walk ${side} ${engine}: expected ${CHECKS * WINDOWS}, ran ${ran}, passed ${ran - failed.length}; red: ${names.join(", ") || "none"}; ${right ? "as it should be" : "NOT as it should be"}`);
process.exit(right ? 0 : 1);
