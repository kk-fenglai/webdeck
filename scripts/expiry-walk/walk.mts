// Temporary: fix/link-expiry in real browsers, against a production build whose server is in UTC and a real PostgreSQL.
//   walk.mts chromium | firefox | webkit desktop | phone zh | en [slides | page]
// The numbers in the steps' names are those of the walk in the report. Its step 7, the notes' line breaks, is judged where each note shows.
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { linkOf, openToAll, seed, stored, WORD, write, type Company, type Project } from "./seed.mts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt");
const SITE = process.env.SITE ?? "http://localhost:3000";
const [engine, view, lang] = process.argv.slice(2) as ["chromium" | "firefox" | "webkit", "desktop" | "phone", "zh" | "en"];
const only = process.argv[5], EXPIRES_IN = Number(process.env.EXPIRES_IN ?? 30_000);
const part = `${engine}-${view}-${lang}`, [width, height] = { desktop: [1366, 900], phone: [390, 844] }[view];
const SHANGHAI = "Asia/Shanghai", LOS_ANGELES = "America/Los_Angeles";

// The sentences as they were settled, not taken from the site's own list.
const ENDS_WITH_DAY = { zh: "到那天结束时失效（按你所在的时区）。过期后显示「链接已过期」。", en: "Stops working at the end of that day, in your time zone. Shows “link expired” afterwards." }[lang];
const endsAt = (month: number, day: number, time: string) => ({
  zh: `现在的失效时间是 ${month}/${day} ${time}（按你所在的时区）。换一个日期，就改成到那天结束时失效。过期后显示「链接已过期」。`,
  en: `Expiry is set to ${day} ${month === 1 ? "Jan" : "Dec"}, ${time}, in your time zone. Pick another day and the link stops working at the end of that day. Shows “link expired” afterwards.`,
})[lang];
const REFUSED = { zh: "内容无效", en: "This content can't be saved" }[lang];
const CLOSED = { zh: "此链接已过期", en: "This link has expired" }[lang];

let expected = 0, ran = 0, passed = 0;
const check = (what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${part}: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 900)); };
const until = async (ok: () => Promise<boolean> | boolean, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await ok()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
/** `checks` parts of the walk; one that breaks off leaves its checks not run, which the count at the end shows. */
const step = async (name: string, checks: number, run: () => Promise<void>) => {
  expected += checks;
  const before = ran;
  try { await run(); } catch (e) { console.log(`FAIL ${part}: ${name} broke off`, String((e as Error).stack ?? e).slice(0, 900)); }
  if (ran - before !== checks) console.log(`FAIL ${part}: ${name}: ${checks} checks expected, ${ran - before} ran`);
};

/** React's errors when the browser writes something else than the server, minified and not. */
const HYDRATION = /react error #(418|419|421|422|423|425)\b|react\.dev\/errors\/(418|419|421|422|423|425)\b|hydrat|didn't match|did not match/i;
const told: string[] = [];

/** `zone`: the browser's. Without one the caller sets it, page by page. */
async function open(browser: any, { zone, signedIn }: { zone?: string; signedIn?: string }) {
  const context = await browser.newContext({ viewport: { width, height }, ...(zone ? { timezoneId: zone } : {}), locale: lang === "en" ? "en-GB" : "zh-CN" });
  const cookies = [["lang", lang], ...(signedIn ? [["authjs.session-token", await encode({ token: { sub: signedIn }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" })]] : [])];
  await context.addCookies(cookies.map(([name, value]) => ({ name, value, url: SITE })));
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  let sent = 0, answered = 0;
  const isSave = (r: any) => r.method() === "POST" && !!r.headers()["next-action"];
  page.on("request", (r: any) => { if (isSave(r)) sent++; });
  page.on("requestfinished", (r: any) => { if (isSave(r)) answered++; });
  page.on("requestfailed", (r: any) => { if (isSave(r)) answered++; });
  page.on("console", (m: any) => { if (m.type() === "error") told.push(m.text()); });
  page.on("pageerror", (e: any) => told.push(String(e?.message ?? e)));
  const dialog = page.locator("dialog[open]"), field = dialog.locator("input[name=expiresAt]"), button = dialog.locator("form:has(input[name=expiresAt]) button[type=submit]");
  const note = dialog.locator("label:has(input[name=expiresAt]) > span").last();
  const settled = async () => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(400); };
  const ready = () => until(async () => await button.count() === 1 && await button.isEnabled().catch(() => false), 30_000);
  const day = () => field.inputValue() as Promise<string>;
  return {
    context, page, dialog, field, settled, day,
    tz: async () => (await context.cookies(SITE)).find((c: any) => c.name === "tz")?.value as string | undefined,
    /** Opens the publish dialog. A page that asks for itself again breaks off the first load, which is no failure. */
    panel: async (p: Project, inZone = zone) => {
      await page.goto(`${SITE}${p.path}?tab=publish`, { waitUntil: "load", timeout: 60_000 }).catch((e: Error) => { if (!/interrupted|ERR_ABORTED|NS_BINDING_ABORTED|cancel/i.test(e.message)) throw e; });
      await until(async () => (await context.cookies(SITE)).some((c: any) => c.name === "tz" && c.value === inZone));
      await settled();
      if (!await ready()) throw new Error("the publish dialog did not open");
    },
    /** Sets the field as a date picker does: the whole day at once. Says what the browser made of it. */
    pick: (value: string) => page.evaluate(`(() => {
      const el = document.querySelector("dialog[open] input[name=expiresAt]");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event("input", { bubbles: true }));
      return el.value;
    })()`) as Promise<string>,
    valid: () => page.evaluate(`document.querySelector("dialog[open] input[name=expiresAt]").checkValidity()`) as Promise<boolean>,
    /** Presses the button: whether anything was sent to the server. */
    save: async () => {
      const before = sent;
      await button.click();
      if (!await until(() => sent > before, 3_000)) return false;
      if (!await until(() => answered >= sent, 30_000)) throw new Error("the save was not answered");
      await settled();
      await ready();
      return true;
    },
    alert: async () => (await dialog.locator("[role=alert]").allInnerTexts()).join(" | ") as string,
    /** What the dialog says: "2027-12-31 | <the note>". */
    says: async () => `${await day()} | ${(await note.innerText()).trim()}`,
    /** What is wrong with how the note is laid out, or nothing. */
    layout: async () => {
      await note.scrollIntoViewIfNeeded();
      return await page.evaluate(`(() => {
        const dialog = document.querySelector("dialog[open]"), el = [...dialog.querySelectorAll("label:has(input[name=expiresAt]) > span")].pop();
        const range = document.createRange(); range.selectNodeContents(el);
        const lines = [...range.getClientRects()], box = dialog.getBoundingClientRect(), wrong = [];
        if (box.left < 0 || box.right > innerWidth) wrong.push("the dialog is wider than the screen");
        if (lines.some((l) => l.left < box.left || l.right > box.right)) wrong.push("a line leaves the dialog");
        for (let up = el; up && up !== dialog.parentElement; up = up.parentElement) if (up.scrollWidth > up.clientWidth + 1) wrong.push("wider than its place: " + up.tagName + "." + up.className);
        for (const l of lines) { const top = document.elementFromPoint(l.left + Math.min(5, l.width / 2), l.top + l.height / 2); if (!el.contains(top)) wrong.push("covered by " + (top && top.tagName + "." + top.className)); }
        if (!lines.length) wrong.push("no text");
        return wrong;
      })()`) as string[];
    },
    shot: async (name: string, toNote = true) => {
      if (toNote) await note.scrollIntoViewIfNeeded();
      const data: Buffer = await page.screenshot({ type: "jpeg", quality: 40 });
      appendFileSync(`${process.env.SHOTS}.${part}`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${part}-${name} ${i} ${d}\n`).join(""));
    },
  };
}
type Window = Awaited<ReturnType<typeof open>>;

/** Puts the cursor in the n-th part of the date field, whichever of day, month and year this browser has there. */
async function cursorAt(w: Window, n: number) {
  await w.field.focus();
  for (let i = 0; i < 3; i++) await w.page.keyboard.press("ArrowLeft");
  for (let i = 0; i < n; i++) await w.page.keyboard.press("ArrowRight");
}
/** The parts in this browser's order, found by pressing the up arrow in each; empty when its date field has no parts. */
async function partsOf(w: Window): Promise<("year" | "month" | "day")[]> {
  const start = "2028-05-15", found: ("year" | "month" | "day")[] = [];
  await w.pick(start);
  for (let n = 0; n < 3; n++) {
    await cursorAt(w, n);
    await w.page.keyboard.press("ArrowUp");
    const now = (await w.day()).split("-"), at = start.split("-").findIndex((v, i) => v !== now[i]);
    await w.page.keyboard.press("ArrowDown");
    if (at >= 0) found.push((["year", "month", "day"] as const)[at]);
  }
  if (new Set(found).size === 3) return found;
  console.log(`     ${part}: the date field has no parts here (${found.join(", ")}), so it is typed into as text`);
  return [];
}
/** Types a day on the keyboard, part by part, into a field left as `from`. */
async function type(w: Window, value: string, from = "") {
  const parts = await partsOf(w), [year, month, day] = value.split("-"), digits = { year, month, day };
  await w.pick(from);
  if (!parts.length) { await w.field.press("ControlOrMeta+a"); await w.page.keyboard.type(value, { delay: 40 }); return; }
  for (const [n, name] of parts.entries()) if (from.split("-")[["year", "month", "day"].indexOf(name)] !== digits[name]) {
    await cursorAt(w, n);
    await w.page.keyboard.type(digits[name], { delay: 60 });
  }
}
/** What a clock in `zone` shows at a stored moment: "2027-12-31 23:59:59". */
const clockIn = (zone: string, moment: string | null) => moment && new Date(`${moment}Z`).toLocaleString("sv-SE", { timeZone: zone });

async function firstTwo(browser: any, c: Company, p: Project) {
  await step(`1 ${p.kind}: a day picked in Shanghai`, 6, async () => {
    const w = await open(browser, { zone: SHANGHAI, signedIn: c.lin });
    await w.panel(p);
    await type(w, "2027-12-31");
    check(`1 ${p.kind}: 31 December typed on the keyboard is what the field has`, await w.day() === "2027-12-31", await w.day());
    const sent = await w.save(), at = await stored(p.id);
    check(`1 ${p.kind}: PostgreSQL has 15:59:59 UTC, when that day ends in Shanghai`, sent && at === "2027-12-31T15:59:59.000", [sent, at, await w.alert()]);
    check(`1 ${p.kind}: the dialog still says 31 December, with the short note`, await until(async () => await w.says() === `2027-12-31 | ${ENDS_WITH_DAY}`), await w.says());
    const wrong = await w.layout();
    check(`7 ${p.kind}: the short note breaks well`, !wrong.length, wrong);
    await w.shot(`${p.kind}-1-short-note`);
    await w.panel(p);
    check(`1 ${p.kind}: so it does when opened again`, await w.says() === `2027-12-31 | ${ENDS_WITH_DAY}`, await w.says());
    const again = await w.save();
    check(`1 ${p.kind}: saving without a change does not move it`, again && await stored(p.id) === at, [again, await stored(p.id), await w.alert()]);
    await w.context.close();
  });

  await step(`2 ${p.kind}: a colleague in Los Angeles`, 5, async () => {
    const w = await open(browser, { zone: LOS_ANGELES, signedIn: c.ana }), says = `2027-12-31 | ${endsAt(12, 31, "07:59")}`;
    await w.panel(p);
    check(`2 ${p.kind}: sees 31 December, and that it ends at 07:59 there`, await w.says() === says, await w.says());
    const wrong = await w.layout();
    check(`7 ${p.kind}: the long note breaks well`, !wrong.length, wrong);
    await w.shot(`${p.kind}-2-long-note`);
    await w.dialog.locator("input[data-pw-toggle]").check();
    await w.dialog.locator("input[name=password]").fill("mueller2026");
    const sent = await w.save();
    check(`2 ${p.kind}: their password is saved`, sent && !!(await linkOf(p.id)).passwordHash, [sent, await w.alert()]);
    check(`2 ${p.kind}: and the moment is as it was`, await stored(p.id) === "2027-12-31T15:59:59.000", await stored(p.id));
    check(`2 ${p.kind}: and the dialog says the same`, await until(async () => await w.says() === says), await w.says());
    await w.context.close();
  });
}

async function fiveDigits(browser: any, c: Company, p: Project) {
  await step(`6 ${p.kind}: a year of five digits`, 4, async () => {
    const before = "2027-12-31T15:59:59.000", w = await open(browser, { zone: SHANGHAI, signedIn: c.lin });
    await write(p.id, before);
    await w.panel(p);
    await type(w, "20271-12-31", "2028-12-31");
    const day = await w.day(), valid = await w.valid(), stopped = /^\d{4}-/.test(day) || !valid;
    await w.shot(`${p.kind}-6-typed`);
    check(`6 ${p.kind}: typed on the keyboard, it does not get in, or the browser objects`, stopped, [day, valid]);
    const sent = await w.save(), at = await stored(p.id), alert = await w.alert();
    console.log(`     ${part}: typing 20271 left "${day}", valid ${valid}; then ${!sent ? "nothing was sent" : alert ? `the server refused: ${alert}` : `it was saved as ${at}`}`);
    // whatever the keys made of it: nothing sent, refused in words, or kept as the end of the day the field had
    check(`6 ${p.kind}: and the button does what the field says`, !sent ? !valid && at === before : alert ? alert.includes(REFUSED) && at === before : clockIn(SHANGHAI, at) === `${day} 23:59:59`, [day, valid, sent, alert, at]);

    await write(p.id, before);
    await w.panel(p);
    const kept = await w.pick("20271-12-31"), objects = !await w.valid(), blocked = !await w.save();
    await w.shot(`${p.kind}-6-out-of-range`);
    check(`6 ${p.kind}: given to the field as a whole, the browser holds the save back`, kept === "20271-12-31" && objects && blocked && await stored(p.id) === before, [kept, objects, blocked, await stored(p.id)]);
    await w.page.evaluate(`document.querySelector("dialog[open] input[name=expiresAt]").removeAttribute("max")`);
    await w.pick("20271-12-31");
    const went = await w.save(), refused = await w.alert();
    await w.shot(`${p.kind}-6-refused`, false);
    check(`6 ${p.kind}: without the field's limit the server refuses it in words and keeps the day`, went && refused.includes(REFUSED) && await stored(p.id) === before, [went, refused, await stored(p.id)]);
    await w.context.close();
  });
}

async function theRest(browser: any, c: Company, p: Project) {
  await step(`3 ${p.kind}: the time zone changes while the dialog is open`, 5, async () => {
    // 31 December of Los Angeles, which is 1 January in Shanghai: comparing in the wrong zone would show as someone else's change
    await write(p.id, "2028-01-01T07:59:59");
    const w = await open(browser, { signedIn: c.lin }), clock = await w.context.newCDPSession(w.page);
    await clock.send("Emulation.setTimezoneOverride", { timezoneId: SHANGHAI });
    await w.panel(p, SHANGHAI);
    check(`3 ${p.kind}: in Shanghai it says 1 January, 15:59`, await w.says() === `2028-01-01 | ${endsAt(1, 1, "15:59")}`, await w.says());
    await clock.send("Emulation.setTimezoneOverride", { timezoneId: LOS_ANGELES });
    const tab = await w.context.newPage(), its = await w.context.newCDPSession(tab);
    // tabs that share a process share the zone, and then it is set already
    await its.send("Emulation.setTimezoneOverride", { timezoneId: LOS_ANGELES }).catch((e: Error) => console.log(`     ${part}: ${e.message}`));
    await tab.goto(`${SITE}/home`, { waitUntil: "load" }).catch(() => {});
    check(`3 ${p.kind}: another tab tells the server of Los Angeles`, await until(async () => await w.tz() === LOS_ANGELES), await w.tz());
    await tab.waitForLoadState("networkidle").catch(() => {});
    await w.page.bringToFront();
    check(`3 ${p.kind}: the dialog left open still has its day`, await w.day() === "2028-01-01", await w.day());
    await w.pick("2028-01-10");
    const sent = await w.save(), alert = await w.alert(), at = await stored(p.id);
    check(`3 ${p.kind}: the day picked in it ends in Shanghai, and no one else changed it`, sent && !alert && at === "2028-01-10T15:59:59.000", [sent, alert, at]);
    check(`3 ${p.kind}: afterwards the dialog speaks of Los Angeles`, await until(async () => await w.says() === `2028-01-10 | ${endsAt(1, 10, "07:59")}`), await w.says());
    await w.shot(`${p.kind}-3-moved`);
    await w.context.close();
  });

  await step(`4 ${p.kind}: no expiry`, 2, async () => {
    const w = await open(browser, { zone: SHANGHAI, signedIn: c.lin });
    await w.panel(p);
    await w.pick("");
    const sent = await w.save();
    check(`4 ${p.kind}: a day taken away is gone from the database`, sent && await stored(p.id) === null, [sent, await stored(p.id), await w.alert()]);
    await w.panel(p);
    check(`4 ${p.kind}: and the field is empty when opened again`, await w.says() === ` | ${ENDS_WITH_DAY}`, await w.says());
    await w.context.close();
  });

  await step(`5 ${p.kind}: a link set before this change`, 4, async () => {
    await write(p.id, "2027-12-31T23:59:59");
    const w = await open(browser, { zone: SHANGHAI, signedIn: c.lin });
    await w.panel(p);
    check(`5 ${p.kind}: it says 1 January, 07:59`, await w.says() === `2028-01-01 | ${endsAt(1, 1, "07:59")}`, await w.says());
    await w.shot(`${p.kind}-5-set-before`);
    await w.pick("2028-01-02");
    await w.save();
    check(`5 ${p.kind}: 2 January ends in Shanghai`, await stored(p.id) === "2028-01-02T15:59:59.000", [await stored(p.id), await w.alert()]);
    await until(async () => await w.says() === `2028-01-02 | ${ENDS_WITH_DAY}`);
    await w.pick("2028-01-01");
    await w.save();
    check(`5 ${p.kind}: and so does 1 January, picked again after it`, await stored(p.id) === "2028-01-01T15:59:59.000", [await stored(p.id), await w.alert()]);
    check(`5 ${p.kind}: with the short note`, await until(async () => await w.says() === `2028-01-01 | ${ENDS_WITH_DAY}`), await w.says());
    await w.context.close();
  });
}

/** A customer before and after the moment. Both links end together, so there is one wait. */
async function customers(browser: any, c: Company) {
  const end = new Date(Math.ceil(Date.now() / 1000) * 1000 + EXPIRES_IN), seen: Record<string, () => Promise<void>> = {};
  for (const p of c.projects) {
    await openToAll(p.id);
    await write(p.id, end.toISOString().slice(0, 19));
    await step(`8 ${p.kind}: before it expires`, 1, async () => {
      const w = await open(browser, { zone: LOS_ANGELES }), { slug } = await linkOf(p.id);
      const visit = async () => { const answer = await w.page.goto(`${SITE}/p/${slug}`, { waitUntil: "load" }); return { status: answer.status() as number, text: (await Promise.all(w.page.frames().map((f: any) => f.locator("body").innerText({ timeout: 5_000 }).catch(() => "")))).join("\n") }; };
      let first = await visit();
      await until(async () => first.text.includes(WORD) || (first = await visit()).text.includes(WORD), 10_000);
      check(`8 ${p.kind}: a customer reads it before the moment`, Date.now() < end.getTime() && first.status === 200 && first.text.includes(WORD), [new Date(), end, first]);
      seen[p.kind] = async () => {
        const now = await visit();
        await w.shot(`${p.kind}-8-expired`, false);
        check(`8 ${p.kind}: after it they read that the link has expired`, now.status === 410 && now.text.includes(CLOSED) && !now.text.includes(WORD), now);
        await w.context.close();
      };
    });
  }
  await new Promise((r) => setTimeout(r, Math.max(0, end.getTime() + 1500 - Date.now())));
  for (const p of c.projects) await step(`8 ${p.kind}: after it expired`, 1, async () => { await seen[p.kind](); });
}

/** Proof that the judge of the notes' line breaks sees what it is there for. */
async function control(browser: any, c: Company, p: Project) {
  await step("7: control", 1, async () => {
    const w = await open(browser, { zone: SHANGHAI, signedIn: c.lin });
    await w.panel(p);
    await w.page.addStyleTag({ content: "dialog[open] label:has(input[name=expiresAt]) > span { white-space: nowrap }" });
    const wrong = await w.layout();
    check("7: a note that does not break is noticed", wrong.length > 0, wrong);
    await w.context.close();
  });
}

const browser = await web("playwright-core")[engine].launch();
const company = await seed(part, lang);
if (only) company.projects = company.projects.filter((p) => p.kind === only);
for (const p of company.projects) {
  await firstTwo(browser, company, p);
  await fiveDigits(browser, company, p);
  if (engine === "chromium") await theRest(browser, company, p);
}
if (engine === "chromium") {
  await control(browser, company, company.projects[0]);
  await customers(browser, company);
}
await browser.close();
await step("console", 1, async () => {
  const bad = told.filter((m) => HYDRATION.test(m));
  check("the console has no hydration error", bad.length === 0, bad);
  for (const m of new Set(told)) console.log("     console:", m.slice(0, 300));
});
console.log(`checks (${part}): expected ${expected}, ran ${ran}, passed ${passed}`);
process.exit(ran === expected && passed === expected ? 0 : 1);
