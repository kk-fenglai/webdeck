import { encode } from "next-auth/jwt";
import * as playwright from "playwright-core";

const side = process.env.SIDE!, after = side === "after", engine = process.argv[2] as "chromium" | "firefox" | "webkit";
const SITE = "http://localhost:3000", COOKIE = "authjs.session-token", EXPECTED = 48;
let ran = 0, passed = 0;
const token = await encode({ token: { sub: "a", sessionVersion: 0 }, secret: process.env.AUTH_SECRET!, salt: COOKIE });
const browser = await playwright[engine].launch();
const NUMBERS = {
  zh: ["500 ml", "US$1.20 起", "起订量 500 件", "不少于 100 件", "30 天", "520mm", "390mm", "280mm", "每箱 24 件", "500 件以上", "US$1.45", "3000 件以上", "30% 定金", "70%"],
  en: ["500 ml", "from US$1.20", "MOQ 500 pcs", "at least 100 pcs", "30 days", "520mm", "390mm", "280mm", "24 pcs", "500 pcs and up", "US$1.45", "3000 pcs and up", "30% deposit", "70%"],
};
const entities = (s: string) => s.replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");

for (const l of ["zh", "en"] as const) for (const view of ["desktop", "phone"] as const) {
  const zh = l === "zh", phone = view === "phone", L = (a: string, b: string) => (zh ? a : b), c = `${l}-${view}`;
  const check = (name: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(ok ? "ok" : "FAIL", `${side} ${engine} ${c}: ${name}`, ok ? "" : JSON.stringify(more)); };
  const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 900 }, deviceScaleFactor: phone ? 2 : 1, hasTouch: phone, ...(engine === "firefox" ? {} : { isMobile: phone }), locale: zh ? "zh-CN" : "en-US", reducedMotion: "reduce" });
  await ctx.addCookies([[COOKIE, token], ["lang", l], ["tz", "Europe/Berlin"]].map(([name, value]) => ({ name, value, url: SITE })));
  const page = await ctx.newPage(); page.setDefaultTimeout(30_000);
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const box = page.locator("dialog[open]"), left = box.locator(".note-warn"), rules = box.locator("aside");
  const shot = async (name: string) => {
    if (engine !== "chromium" && name !== "rules") return;
    await page.evaluate(() => document.fonts.ready.then(() => {}));
    const jpg = await page.screenshot({ type: "jpeg", quality: 80 });
    jpg.toString("base64").match(/.{1,4000}/g)!.forEach((d, i) => console.log(`SHOT ${name}-${c}-${engine}-${side} ${i} ${d}`));
  };
  const translate = async (code: string, name: string, picture: string) => {
    await box.locator("select[name=lang]").selectOption(code);
    await box.getByRole("button", { name: L("翻译", "Translate"), exact: true }).click();
    await box.getByText(L(`已生成 ${name} 版本。`, `${name} version generated.`), { exact: true }).waitFor();
    await page.waitForTimeout(300);
    await shot(picture);
    return (await left.count()) ? left.innerText() : "";
  };
  try {
    await page.goto(`${SITE}/slides/${engine}-${c}?tab=languages`, { waitUntil: "load" });
    await box.waitFor(); await page.waitForTimeout(1000);

    const text = await rules.innerText(), wide = await rules.evaluate((el) => el.querySelector("ul")!.getBoundingClientRect().width / el.getBoundingClientRect().width);
    const cost = new RegExp(`OPENAI_MODEL|token|^${L("成本", "Cost")}$`, "im");
    check("the model and its tokens are named before and not after", cost.test(text) === !after, text);
    check("the four rules are there", (await rules.locator("li").count()) === 4 && text.toUpperCase().includes(L("规则", "RULES")), text);
    check("the rules take the whole width", after || phone ? wide > 0.95 : wide < 0.55, wide);
    await rules.evaluate((el) => el.scrollIntoView({ block: "end" })); await page.waitForTimeout(200);
    await shot("rules");

    const one = await translate("de", "Deutsch", "one");
    check("one text left", one.includes(L("Deutsch 版本有 1 处没有翻译，保留了原文：", "Not translated in the Deutsch version, kept in the original wording (1):")) && one.includes(L("起订量 500 件", "MOQ 500 pcs")), one);
    const many = await translate("fr", "Français", "many");
    check("ten left, five shown", /(另外还有|And) 5\b/.test(many) && (await left.locator("li").count()) === 5 && !many.includes("Deutsch"), many);
    check("fits the window", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("dialog[open]")].every((d) => d.scrollWidth <= d.clientWidth)));
    const all = await translate("es", "Español", "all");
    check("all translated, nothing said", all === "", all);

    const lost: string[] = [];
    for (const code of ["de", "fr", "es"]) {
      const res = await page.request.get(`${SITE}/api/decks/${engine}-${c}/preview?lang=${code}`), html = await res.text();
      const words = entities(html.replace(/<(script|style)\b[^]*?<\/\1>/g, " ").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ");
      if (res.status() !== 200) lost.push(`${code}: ${res.status()}`);
      for (const n of NUMBERS[l]) if (!words.includes(n)) lost.push(`${code}: ${n}`);
      if (!html.includes('href="https://example.com/certs"')) lost.push(`${code}: the link`);
      if ((code === "es") !== words.includes(L("(es) 起订量", "(es) MOQ"))) lost.push(`${code}: not the version asked for`);
    }
    check("every number, price, size and link is in all three versions", lost.length === 0, lost);

    await box.locator("li", { hasText: "Deutsch" }).getByRole("button", { name: L("重新翻译", "Re-translate") }).click(); await left.waitFor();
    check("told again after translating again", (await left.innerText()).includes("Deutsch"));
    await page.reload({ waitUntil: "load" }); await box.waitFor(); await page.waitForTimeout(800);
    check("gone after loading again", (await left.count()) === 0 && !page.url().includes("untranslated"), page.url());
    check("the three versions are listed", (await box.locator("section li").count()) === 3);
  } catch (e) { check("the walk went to its end", false, String(e).slice(0, 600)); await shot("rules"); }
  check("no error on the page", errors.length === 0, errors);
  await ctx.close();
}
await browser.close();
console.log(`walk ${side} ${engine}: expected ${EXPECTED}, ran ${ran}, passed ${passed}`);
process.exit(ran === EXPECTED && passed === EXPECTED ? 0 : 1);
