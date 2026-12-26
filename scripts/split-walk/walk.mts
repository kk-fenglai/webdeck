// Temporary: every letter of long code, addresses, mail and model numbers beside and under a picture and a chart, in every theme.
//   walk.mts [chromium|firefox|webkit] [theme ...]   OLD=1: the runtime before, which must fail.   OUT=<folder>: pictures.
import { writeFileSync } from "node:fs";
import type { Page } from "playwright-core";
import { before, build, check, done, launch, show, THEMES, type Engine } from "./lib.mts";
import { ALONE, data, DECK, fence, line, LONG, SHORT, split, url } from "./decks.mts";
import { measure } from "./measure.mts";
const [engine, ...named] = process.argv.slice(2), themes = named.length ? named : THEMES, browser = await launch(engine as Engine), out = process.env.OUT, ALL = [...SHORT, ...LONG];
const VIEWS = [["present", 1280, 720], ["web", 1366, 768], ["paper", 1280, 720], ["phone", 390, 844]] as const, off = (a: number, b: number) => Math.abs(a - b) > 2;
const press = split(url(), `- one\n\n${fence([line(1)])}`);
const jobs = [...themes], sheets: Record<string, string> = {};
await Promise.all([0, 1].map(async () => { for (let theme; (theme = jobs.shift()); ) {
  const make = (md: string) => { const html = build(md, theme!, "en", data); return process.env.OLD ? before(html) : html; };
  const open = async (md: string) => { const p = await browser.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" }); await show(p, make(md), "?mode=present"); await p.addStyleTag({ content: "@media all{*,*::before,*::after{transition:none!important;animation:none!important}.wd-rv{opacity:1!important;transform:none!important}}" }); await p.waitForTimeout(400); return p; };
  const p = await open(DECK);
  for (const [view, width, height] of VIEWS) {
    const print = view === "paper", phone = view === "phone";
    await p.setViewportSize({ width, height }); await p.emulateMedia({ media: print ? "print" : null });
    await p.evaluate(([m, print]) => { (window as any).webdeck.setMode(m); if (print) dispatchEvent(new Event("beforeprint")); }, [view === "present" ? "present" : print ? "read" : "web", print] as const);
    await p.waitForTimeout(500);
    const alone = []; for (let i = 1; i <= ALONE.length; i++) alone.push(await p.evaluate(measure, { n: i, print, phone: false }));
    for (const [i, s] of ALL.entries()) {
      const n = ALONE.length + i + 1, m = await p.evaluate(measure, { n, print, table: s.table, phone }), said = [...m.wrong], want = alone[0].columns[0];
      if (s.alone !== undefined && (m.media.length !== 1 || off(m.media[0], alone[s.alone].media[0]))) said.push(`the picture or chart is ${m.media.map(Math.round)} wide, and ${Math.round(alone[s.alone].media[0])} alone`);
      if (!s.table && m.columns.some((c) => c.some((w) => off(w, want[0]) && off(w, want[1])))) said.push(`the columns are ${JSON.stringify(m.columns)} wide, and ${want} otherwise`);
      if (print && i >= SHORT.length) { sheets[s.name] = `${sheets[s.name] ?? ""} ${m.sheets}`; if (m.sheets < 2) said.push("it takes one sheet only: the check itself"); }
      check(`${theme} | ${view} | ${s.name}`, !said.length, said.slice(0, 4).join("; "));
      if (out && ["light", "vellum"].includes(theme!) && ["code beside a picture", "address beside a picture", "addresses and code", "code under a picture"].includes(s.name)) {
        const file = `${out}/${engine}-${theme}-${s.name.replace(/ /g, "-")}-${view}`;
        if (print) { let k = 0; for (const e of await p.$$(`.slide[data-index="${n}"]`)) if (await e.evaluate((x) => (x as HTMLElement).offsetHeight)) writeFileSync(`${file}-${++k}.png`, await e.screenshot()); }
        else { await p.evaluate(({ n, view }) => { if (view === "present") (window as any).webdeck.go(n); else { document.querySelectorAll(".wd-frame").forEach((f) => f.classList.add("wd-in")); scrollTo({ top: document.querySelectorAll(".wd-frame")[n - 1].getBoundingClientRect().top + scrollY, behavior: "instant" }); } }, { n, view });
          await p.waitForFunction((v) => v !== "present" || getComputedStyle(document.querySelector(".slide.wd-active")!).opacity === "1", view); await p.waitForTimeout(150); writeFileSync(`${file}.png`, await p.screenshot()); }
      }
    }
    if (print) await p.evaluate(() => dispatchEvent(new Event("afterprint")));
  }
  await p.close();
  const q: Page = await open(press);
  for (const mode of ["present", "web"]) {
    await q.evaluate((m) => (window as any).webdeck.setMode(m), mode); await q.waitForTimeout(400);
    const r = await q.evaluate(() => { const a = document.querySelector<HTMLAnchorElement>(".slide a")!, s = getSelection()!, copy = (e: Element) => { s.selectAllChildren(e); return s.toString().trim(); }; a.scrollIntoView({ block: "center", behavior: "instant" }); return { hit: [...a.getClientRects()].map((r) => document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest("a") === a), text: copy(a), code: copy(document.querySelector(".slide pre")!), href: a.href }; });
    // one theme shows links in capitals, and Chromium and WebKit copy them so
    const text = theme === "emerald-editorial" ? r.text.toLowerCase() === url().toLowerCase() : r.text === url();
    check(`${theme} | ${mode} | every line of the address opens it, and copied it is one line`, (r.hit.length > 1 || theme === "emerald-editorial") && r.hit.every(Boolean) && text && r.code === line(1) && r.href === url(), r);
  }
  await q.close();
} }));
await browser.close();
console.log(`${engine}: sheets per theme:`, sheets);
done(themes.length * (ALL.length * VIEWS.length + 2));
