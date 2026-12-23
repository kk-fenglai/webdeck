// Temporary: fix/local-time in real browsers, against a production build whose server is in UTC. Says what is right and what is not.
//   walk.mts chromium | firefox | webkit [desktop | phone], walk.mts pdf | dev
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { translate } from "../../apps/web/lib/i18n/core";
import { AHEAD, dayIn, M, NAME, pages, PASSWORD, reads, seed, sentIn, SERVERS_TIME, sevenDays, wrongIn, type Lang, type Seeded, type Zone } from "./seed.mts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt");
const SITE = process.env.SITE ?? "http://localhost:3000";
const VIEWS = [["desktop", 1366, 900], ["phone", 390, 844]] as const;
type View = (typeof VIEWS)[number];
const part = process.argv[2], only = process.argv[3];
let expected = 0, ran = 0, passed = 0;
const check = (what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 900)); };
const until = async (ok: () => Promise<boolean> | boolean, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await ok()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
/** `checks` parts of the walk; one that breaks off leaves its checks not run, which the count at the end shows. */
const step = async (name: string, checks: number, run: () => Promise<void>) => {
  expected += checks;
  const before = ran;
  try { await run(); } catch (e) { console.log(`FAIL ${name} broke off`, String((e as Error).stack ?? e).slice(0, 900)); }
  if (ran - before !== checks) console.log(`FAIL ${name}: ${checks} checks expected, ${ran - before} ran`);
};
const shot = (name: string, data: Buffer) => appendFileSync(`${process.env.SHOTS}.${[part, only].filter(Boolean).join("-")}`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${name} ${i} ${d}\n`).join(""));

/** React's errors when the browser writes something else than the server, minified and not, and its warning about script tags. */
const HYDRATION = /react error #(418|419|421|422|423|425)\b|react\.dev\/errors\/(418|419|421|422|423|425)\b|hydrat|didn't match|did not match|script tag/i;
const told: string[] = [];

/** Notes, as each frame is about to be painted, whether the server's time can be read in it. Outlives a reload. */
const WATCH = `if (top === self) { (function look() {
  try {
    var n = JSON.parse(sessionStorage.watched || '{"frames":0,"wrong":0,"right":0}'), text = document.body ? document.body.innerText : "";
    n.frames++; if (${SERVERS_TIME}.test(text)) n.wrong++; if (/23 Dec, 07:/i.test(text)) n.right++;
    sessionStorage.watched = JSON.stringify(n);
  } catch (e) {}
  requestAnimationFrame(look);
})(); }`;

type As = { zone: Zone; view: View; lang?: Lang; signedIn?: string; tz?: string; headers?: Record<string, string> };
async function open(browser: any, name: string, { zone, view: [, width, height], lang = "en", signedIn, tz, headers }: As) {
  const context = await browser.newContext({ viewport: { width, height }, timezoneId: zone, locale: lang === "en" ? "en-GB" : "zh-CN", extraHTTPHeaders: headers });
  const cookies = [["lang", lang], ...(tz ? [["tz", tz]] : []), ...(signedIn ? [["authjs.session-token", await encode({ token: { sub: signedIn }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" })]] : [])];
  await context.addCookies(cookies.map(([key, value]) => ({ name: key, value, url: SITE })));
  await context.addInitScript(WATCH);
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const documents: string[] = [], messages: string[] = [];
  page.on("request", (r: any) => { if (r.isNavigationRequest() && r.frame() === page.mainFrame()) documents.push(new URL(r.url()).pathname); });
  page.on("console", (m: any) => { if (m.type() === "error" || m.type() === "warning") messages.push(m.text()); });
  page.on("pageerror", (e: any) => messages.push(String(e?.message ?? e)));
  const text = () => page.locator("body").innerText().catch(() => "") as Promise<string>;
  return {
    context, page, documents, messages, text,
    t: (zh: string) => translate(lang, zh),
    /** Opens an address. A page that asks for itself again breaks off the first load, which is no failure. */
    go: async (path: string) => { await page.goto(SITE + path, { waitUntil: "load", timeout: 60_000 }).catch((e: Error) => { if (!/interrupted|ERR_ABORTED|NS_BINDING_ABORTED|cancel/i.test(e.message)) throw e; }); },
    settled: async () => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(500); },
    shows: (what: string) => until(async () => (await text()).toLowerCase().includes(what.toLowerCase())),
    tz: async () => (await context.cookies(SITE)).find((c: any) => c.name === "tz")?.value as string | undefined,
    watched: () => page.evaluate("JSON.parse(sessionStorage.watched)") as Promise<{ frames: number; wrong: number; right: number }>,
    shot: async (what: string) => shot(`${name}-${what}`, await page.screenshot({ type: "jpeg", quality: 40 })),
    close: async () => { for (const m of messages) told.push(`${name}: ${m}`); await context.close(); },
  };
}
type Window = Awaited<ReturnType<typeof open>>;

async function signIn(w: Window, email: string) {
  await w.page.locator("input[name=email]").fill(email);
  await w.page.locator("input[name=password]").fill(PASSWORD);
  await w.page.locator("form button[type=submit]").click();
  await w.page.waitForURL(/\/home/);
}

const dashboard = [M.visit, M.firstVisit];
/** What every browser is asked: signing in, the times on the first page, and the second load. */
async function main(browser: any, name: string, view: View, s: Seeded) {
  await step(`${name}: signing in`, 4, async () => {
    const w = await open(browser, name, { zone: "Asia/Shanghai", view });
    await w.go("/login");
    check(`${name}: the sign-in page tells the zone without a second load`, await until(async () => await w.tz() === "Asia/Shanghai") && w.documents.length === 1, [await w.tz(), w.documents]);
    await signIn(w, s.email);
    await w.shows(reads("Asia/Shanghai", M.slides, "en"));
    await w.settled();
    const wrong = wrongIn(await w.text(), { minutes: [M.slides, M.page] }, "Asia/Shanghai", "en");
    check(`${name}: home has the times of Shanghai after signing in`, !wrong.length, wrong);
    check(`${name}: home was not loaded a second time`, w.documents.filter((d) => d === "/home").length <= 1, w.documents);
    const seen = await w.watched();
    check(`${name}: no frame on the way had the server's time`, seen.wrong === 0 && seen.right > 0, seen);
    console.log(`     documents: ${w.documents.join(" ")}`);
    await w.shot("home");
    await w.close();
  });

  await step(`${name}: signed in from before`, 6, async () => {
    const w = await open(browser, name, { zone: "Asia/Shanghai", view, signedIn: s.user.id });
    const first = await (await w.context.request.get(`${SITE}/dashboard`)).text();
    check(`${name}: the first answer is in the server's zone, so there is something to hide`, SERVERS_TIME.test(first));
    let frames: { at: number; data: string }[] = [], faster = async () => {};
    if (part === "chromium") {
      const cdp = await w.context.newCDPSession(w.page);
      const speed = (latency: number, bytes: number) => cdp.send("Network.emulateNetworkConditions", { offline: false, latency, downloadThroughput: bytes, uploadThroughput: bytes });
      await cdp.send("Network.enable");
      await speed(150, 200_000);
      faster = () => speed(0, -1);
      cdp.on("Page.screencastFrame", (f: any) => { frames.push({ at: f.metadata.timestamp, data: f.data }); void cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}); });
      await cdp.send("Page.startScreencast", { format: "jpeg", quality: 35, maxWidth: 700, maxHeight: 460, everyNthFrame: 1 });
    }
    await w.go("/dashboard");
    await until(async () => (await w.text()).includes(reads("Asia/Shanghai", M.visit, "en")), 40_000);
    await w.settled();
    const wrong = wrongIn(await w.text(), { minutes: dashboard }, "Asia/Shanghai", "en"), seen = await w.watched();
    check(`${name}: it ends with the times of Shanghai`, !wrong.length, wrong);
    check(`${name}: it was loaded twice`, w.documents.length === 2, w.documents);
    check(`${name}: no painted frame had the server's time`, seen.wrong === 0 && seen.right > 0, seen);
    console.log(`     frames watched: ${JSON.stringify(seen)}, pictures: ${frames.length}`);
    frames = frames.filter((f, i) => f.data !== frames[i - 1]?.data);
    if (view[0] === "desktop") frames.slice(0, 8).forEach((f, i) => shot(`${name}-frame${i}-at-${Math.round((f.at - frames[0].at) * 1000)}ms`, Buffer.from(f.data, "base64")));
    await w.shot("dashboard");
    w.documents.length = 0;
    await faster();
    await w.page.reload({ waitUntil: "load" });
    await w.settled();
    check(`${name}: opened again it is loaded once`, w.documents.length === 1, w.documents);
    check(`${name}: and still has the times of Shanghai`, !wrongIn(await w.text(), { minutes: dashboard }, "Asia/Shanghai", "en").length);
    await w.close();
  });

  await step(`${name}: versions`, 1, async () => {
    const w = await open(browser, name, { zone: "Asia/Shanghai", view, signedIn: s.user.id, tz: "Asia/Shanghai" });
    await w.go(`/slides/${s.slides.id}?tab=versions`);
    await w.settled();
    const wrong = wrongIn(await w.text(), { minutes: [M.version1, M.version2] }, "Asia/Shanghai", "en");
    check(`${name}: times a browser writes itself are the server's to the letter`, !wrong.length, wrong);
    await w.close();
  });
}

/** Proof that the two watchers see what they are there for. */
async function controls(browser: any, name: string, view: View, s: Seeded) {
  const change = async (w: Window, path: string, from: RegExp, to: string) => {
    const changed: boolean[] = [];
    await w.page.route((u: URL) => u.pathname === path, async (route: any) => {
      if (route.request().resourceType() !== "document") return route.continue();
      const answer = await route.fetch(), body = await answer.text();
      changed.push(from.test(body));
      await route.fulfill({ response: answer, body: body.replace(from, to) });
    });
    return changed;
  };
  await step(`${name}: controls`, 2, async () => {
    const w = await open(browser, name, { zone: "Asia/Shanghai", view, signedIn: s.user.id });
    const changed = await change(w, "/dashboard", /document\.documentElement\.style\.visibility="hidden";location\.reload\(\)/, "");
    await w.go("/dashboard");
    await w.settled();
    const seen = await w.watched();
    check(`${name}: without the reload the frames do show the server's time`, changed[0] && seen.wrong > 0, [changed, seen]);
    await w.context.close();
    const l = await open(browser, name, { zone: "Asia/Shanghai", view });
    const altered = await change(l, "/login", /(<button[^>]*type="submit"[^>]*>)[^<]+/, "$1Other words");
    await l.go("/login");
    await l.settled();
    check(`${name}: a page the browser writes otherwise than the server is noticed`, altered[0] && l.messages.some((m) => HYDRATION.test(m)), [altered, l.messages]);
    await l.context.close();
  });
}

async function everything(browser: any, name: string, view: View, s: Seeded) {
  const phone = view[0] === "phone", me = { view, signedIn: s.user.id };

  await step(`${name}: the zone of the address`, 2, async () => {
    const w = await open(browser, name, { ...me, zone: "Asia/Shanghai", headers: { "x-vercel-ip-timezone": "Asia/Shanghai" } });
    await w.go("/dashboard");
    await w.settled();
    check(`${name}: an address in the browser's zone is right with one load`, w.documents.length === 1, w.documents);
    check(`${name}: and has the times of Shanghai`, !wrongIn(await w.text(), { minutes: dashboard }, "Asia/Shanghai", "en").length);
    await w.close();
  });

  const elsewhere = [["Europe/Berlin", "en"], ["America/Los_Angeles", "en"], ["Asia/Shanghai", "zh"], ["Europe/Berlin", "zh"], ["America/Los_Angeles", "zh"]] as const;
  await step(`${name}: other zones, and Chinese`, elsewhere.length, async () => {
    for (const [zone, lang] of elsewhere) {
      const w = await open(browser, name, { ...me, zone, lang });
      await w.go("/home");
      await w.shows(reads(zone, M.slides, lang));
      await w.settled();
      const wrong = wrongIn(await w.text(), { minutes: [M.slides, M.page] }, zone, lang);
      check(`${name}: home in ${zone}, ${lang}: ${reads(zone, M.slides, lang)}`, !wrong.length, wrong);
      if (lang === "zh" || !phone) await w.shot(`home-${zone.split("/")[1]}-${lang}`);
      await w.close();
    }
  });

  await step(`${name}: a cookie that names no zone`, 2, async () => {
    const w = await open(browser, name, { ...me, zone: "Asia/Shanghai", tz: "Mars/Olympus" });
    await w.go("/dashboard");
    await w.shows(reads("Asia/Shanghai", M.visit, "en"));
    await w.settled();
    check(`${name}: Mars/Olympus is put right with one more load`, w.documents.length === 2 && await w.tz() === "Asia/Shanghai", [w.documents, await w.tz()]);
    check(`${name}: and the times are those of Shanghai`, !wrongIn(await w.text(), { minutes: dashboard }, "Asia/Shanghai", "en").length);
    await w.close();
  });

  const rows = pages(s);
  await step(`${name}: every page with a time`, rows.length, async () => {
    const w = await open(browser, name, { ...me, zone: "Asia/Shanghai", tz: "Asia/Shanghai" });
    const drawer = async (zh: string) => { if (phone) await w.page.locator("header").getByRole("button", { name: w.t(zh), exact: true }).click(); };
    for (const row of rows) {
      await w.go(row.path);
      await w.settled();
      if (row.slide) { await drawer("页面"); await w.page.getByRole("navigation", { name: w.t("页面"), exact: true }).getByRole("button", { name: new RegExp(row.slide) }).first().click(); await w.page.waitForTimeout(300); }
      if (row.panel) await drawer("工具");
      if (row.slide) await w.page.getByRole("complementary", { name: w.t("工具"), exact: true }).getByRole("button", { name: w.t("数据"), exact: true }).click();
      await until(async () => !wrongIn(await w.text(), row, "Asia/Shanghai", "en").length, 5_000);
      const wrong = wrongIn(await w.text(), row, "Asia/Shanghai", "en");
      check(`${name}: ${row.what}: ${row.minutes.map((m) => reads("Asia/Shanghai", m, "en", !row.day)).join("; ")}`, !wrong.length, wrong);
      if (!phone || wrong.length || row.slide) await w.shot(row.what.replaceAll(" ", "-"));
    }
    await w.close();
  });

  await step(`${name}: from the landing page to the versions without a full load`, 3, async () => {
    const w = await open(browser, name, { view, zone: "Asia/Shanghai" });
    await w.go("/");
    await w.settled();
    await w.page.locator('a[href="/login"]:visible').first().click();
    await w.page.waitForURL(/\/login/);
    await signIn(w, s.email);
    await w.page.locator(`a[href="/slides/${s.slides.id}"]`).first().click();
    await w.page.waitForURL(/\/slides\//);
    await w.settled();
    console.log(`     documents: ${w.documents.join(" ")}`);
    check(`${name}: only the landing page was a full load`, w.documents.length === 1 && w.documents[0] === "/", w.documents);
    await w.page.getByRole("button", { name: w.t("更多"), exact: true }).click();
    await w.page.getByRole("menuitem", { name: w.t("版本"), exact: true }).click();
    const list = w.page.locator("dialog[open]");
    await list.waitFor();
    const wrong = wrongIn(await list.innerText(), { minutes: [M.version1, M.version2] }, "Asia/Shanghai", "en");
    check(`${name}: the versions have the times of Shanghai`, !wrong.length, wrong);
    check(`${name}: no frame on the way had the server's time`, (await w.watched()).wrong === 0, await w.watched());
    await w.shot("versions-from-landing");
    await w.close();
  });

  await step(`${name}: watermarks`, 9, async () => {
    for (const zone of ["Asia/Shanghai", "Pacific/Kiritimati", "Pacific/Pago_Pago"] as const) {
      const w = await open(browser, name, { ...me, zone, tz: zone });
      for (const path of [`/slides/${s.slides.id}`, `/pages/${s.page.id}`]) {
        const before = dayIn(zone);
        await w.go(path);
        const style = decodeURIComponent(await w.page.locator("[data-watermark]").first().getAttribute("style"));
        check(`${name}: ${path.split("/")[1]} studio, watermark in ${zone}: ${before}`, [before, dayIn(zone)].some((d) => style.includes(`${NAME} · ${d}`)), style.slice(0, 600));
        if (!phone && zone === "Pacific/Kiritimati") { await w.settled(); await w.shot(`watermark-${path.split("/")[1]}`); }
      }
      const day = dayIn(zone), preview = await (await w.context.request.get(`${SITE}/api/decks/${s.slides.id}/preview`)).text();
      check(`${name}: preview, watermark in ${zone}: ${day}`, [day, dayIn(zone)].some((d) => preview.includes(`${NAME} · ${d}`)), preview.match(/Lin Wei[^<]*/)?.[0]);
      await w.close();
    }
  });

  await step(`${name}: the period of new slides`, 1, async () => {
    const zone = "Pacific/Kiritimati", w = await open(browser, name, { ...me, zone, tz: zone }), month = dayIn(zone).slice(0, 7);
    await w.go("/slides/new");
    const period = await w.page.locator("input[name=period]").inputValue();
    check(`${name}: new slides are for ${month}`, period === month, period);
    await w.close();
  });

  await step(`${name}: the last 7 days`, 3, async () => {
    const d = await sevenDays(`${name}-week`, "en"), counts: number[] = [];
    console.log(`     sent at ${d.sent.join(", ")}`);
    for (const zone of ["Asia/Shanghai", "America/Los_Angeles"] as const) {
      const w = await open(browser, name, { view, signedIn: d.user.id, zone, tz: zone });
      await w.go("/dashboard");
      await w.settled();
      const n = sentIn(await w.text(), "en");
      counts.push(n);
      check(`${name}: ${zone} counts ${d.count(zone)} sent`, n === d.count(zone), n);
      await w.shot(`week-${zone.split("/")[1]}`);
      await w.close();
    }
    check(`${name}: the same links make two different numbers`, counts[0] !== counts[1], counts);
  });

  await step(`${name}: links sent to customers`, 2, async () => {
    for (const { slug } of [s.slides, s.page]) {
      const w = await open(browser, name, { view, zone: "Asia/Shanghai" });
      const answer = await w.page.goto(`${SITE}/p/${slug}`, { waitUntil: "load" });
      await w.settled();
      const names = (await w.context.cookies()).map((c: any) => c.name);
      check(`${name}: /p/${slug} opens and sets no tz`, answer.status() === 200 && !names.includes("tz"), [answer.status(), names]);
      await w.close();
    }
  });
}

/** Prints the slides with the site and with the route as it was before this branch, whose clock is set so that the server's day is the viewer's. */
async function pdf(browser: any) {
  const s = await seed("pdf", "en"), dir = "/tmp/time-walk-pdf", zones = ["UTC", "Asia/Shanghai", "Pacific/Kiritimati", "Pacific/Pago_Pago"] as const;
  mkdirSync(dir, { recursive: true });
  const read = (file: string) => {
    const drawn = `${dir}/${file}`;
    mkdirSync(drawn, { recursive: true });
    execFileSync("pdftoppm", ["-r", "72", `${dir}/${file}.pdf`, `${drawn}/p`]);
    return {
      pages: readdirSync(drawn).sort().map((f) => readFileSync(`${drawn}/${f}`)),
      text: execFileSync("pdftotext", ["-layout", `${dir}/${file}.pdf`, "-"]).toString(),
      pictures: execFileSync("pdfimages", ["-list", `${dir}/${file}.pdf`]).toString().trim().split("\n").length - 2,
    };
  };
  const differing = (a: Buffer[], b: Buffer[]) => a.reduce((n, page, i) => { for (let j = 0; j < page.length; j += 3) if (page[j] !== b[i]?.[j] || page[j + 1] !== b[i]?.[j + 1] || page[j + 2] !== b[i]?.[j + 2]) n++; return n; }, 0);
  const printed: Record<string, ReturnType<typeof read>> = {};
  for (const zone of zones) await step(`pdf in ${zone}`, 5, async () => {
    const file = zone.split("/").pop()!, w = await open(browser, "pdf", { view: VIEWS[0], signedIn: s.user.id, zone, tz: zone }), day = dayIn(zone);
    const answer = await w.context.request.get(`${SITE}/api/decks/${s.slides.id}/pdf`, { timeout: 60_000 });
    check(`pdf in ${zone}: it is exported`, answer.status() === 200 && (answer.headers()["content-type"] ?? "").includes("pdf"), [answer.status(), (await answer.text()).slice(0, 200)]);
    writeFileSync(`${dir}/${file}.pdf`, await answer.body());
    execFileSync(process.execPath, ["--import", "tsx", new URL("./old-pdf.mts", import.meta.url).pathname, s.user.id, s.slides.id, `${dir}/${file}-old.pdf`, String(AHEAD[zone])], { cwd: new URL("../../apps/web", import.meta.url), stdio: "inherit", timeout: 90_000 });
    const now = read(file), old = read(`${file}-old`);
    printed[day] = now;
    check(`pdf in ${zone}: 2 pages, as before`, now.pages.length === 2 && old.pages.length === 2, [now.pages.length, old.pages.length]);
    check(`pdf in ${zone}: the same words as before`, now.text === old.text && now.text.includes("Unit price"), [now.text, old.text]);
    check(`pdf in ${zone}: as many pictures as before`, now.pictures === old.pictures, [now.pictures, old.pictures]);
    check(`pdf in ${zone}: every pixel as the old route prints it on ${day}`, differing(now.pages, old.pages) === 0, differing(now.pages, old.pages));
    console.log(`     words: ${JSON.stringify(now.text.replace(/\s+/g, " ").slice(0, 300))}`);
    execFileSync("pdftoppm", ["-r", "72", "-jpeg", "-singlefile", `${dir}/${file}.pdf`, `${dir}/${file}-shot`]);
    shot(`pdf-${file}-${day}`, readFileSync(`${dir}/${file}-shot.jpg`));
    await w.close();
  });
  await step("pdf: days", 1, async () => {
    const days = Object.keys(printed), changed = differing(printed[days[0]].pages, printed[days[1]].pages);
    check(`pdf: another day is another picture (${days.join(", ")})`, days.length >= 2 && changed > 0, changed);
    console.log(`     pixels that differ between the first two days: ${changed}`);
  });
}

/** The development server says in full what a build only numbers, and only it warns about script tags. */
async function dev(browser: any) {
  const s = await seed("dev", "en");
  await step("dev", 3, async () => {
    const w = await open(browser, "dev", { view: VIEWS[0], zone: "Asia/Shanghai" });
    await w.go("/login");
    await w.settled();
    check("dev: the sign-in page opens", (await w.text()).includes("WebDeck"));
    await w.close();
    const d = await open(browser, "dev", { view: VIEWS[0], zone: "Asia/Shanghai", signedIn: s.user.id });
    await d.go("/dashboard");
    await until(async () => !wrongIn(await d.text(), { minutes: dashboard }, "Asia/Shanghai", "en").length, 60_000);
    await d.settled();
    check("dev: the dashboard has the times of Shanghai", !wrongIn(await d.text(), { minutes: dashboard }, "Asia/Shanghai", "en").length);
    await d.go(`/slides/${s.slides.id}?tab=versions`);
    await until(async () => !wrongIn(await d.text(), { minutes: [M.version1, M.version2] }, "Asia/Shanghai", "en").length, 60_000);
    await d.settled();
    check("dev: the versions have the times of Shanghai", !wrongIn(await d.text(), { minutes: [M.version1, M.version2] }, "Asia/Shanghai", "en").length);
    await d.close();
  });
}

const engine = part === "pdf" || part === "dev" ? "chromium" : part;
const browser = await web("playwright-core")[engine].launch();
if (part === "pdf") await pdf(browser);
else if (part === "dev") await dev(browser);
else for (const view of VIEWS.filter(([name]) => !only || name === only)) {
  const name = `${part}-${view[0]}`, s = await seed(name, "en");
  await main(browser, name, view, s);
  if (part !== "chromium") continue;
  if (view[0] === "desktop") await controls(browser, name, view, s);
  await everything(browser, name, view, s);
}
await browser.close();
if (part !== "pdf") await step("console", 1, async () => {
  const bad = told.filter((m) => HYDRATION.test(m));
  check(`${part}: the console has no hydration error and no warning about script tags`, bad.length === 0, bad);
  for (const m of new Set(told)) console.log("     console:", m.slice(0, 300));
});
console.log(`checks (${[part, only].filter(Boolean).join(" ")}): expected ${expected}, ran ${ran}, passed ${passed}`);
process.exit(ran === expected && passed === expected ? 0 : 1);
