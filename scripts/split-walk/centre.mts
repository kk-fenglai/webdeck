// Temporary: charts on centred slides in every theme: as wide as on a normal slide, every letter there, and from how many lines of text on the slide no longer fits.
//   centre.mts <chromium|firefox|webkit> [theme ...]   OLD=1: the runtime and themes before, which must fail
import { before, build, check, done, launch, show, THEMES, type Engine } from "./lib.mts";
import { data, point } from "./decks.mts";
import { measure } from "./measure.mts";
const [engine, ...named] = process.argv.slice(2), themes = named.length ? named : THEMES, b = await launch(engine as Engine), C = "<!-- .class: center -->\n\n", V = "<!-- .class: cover -->\n\n", T = "## Orders of the year\n\n", BAR = "{{chart:bar}}", TAB = "{{chart:tab}}";
const lines = (n: number) => Array.from({ length: n }, (_, i) => point(i + 1)).join("\n") + (n ? "\n\n" : ""), K = [0, 1, 2, 3, 4, 5, 6];
const S: [string, string, number][] = [["plain, a chart", `${T}${BAR}`, 0], ["plain, a table", `${T}${TAB}`, 0], ...K.map((k) => [`centred, ${k} lines and a chart`, `${C}${T}${lines(k)}${BAR}`, 0] as [string, string, number]), ["centred, a chart and text after it", `${C}${T}${BAR}\n\nAfter it`, 0], ["centred, two charts", `${C}${T}${BAR}\n\n${BAR}`, 0], ["centred, a table", `${C}${T}${TAB}`, 1], ["centred, 6 lines and a table", `${C}${T}${lines(6)}${TAB}`, 1], ["cover, a chart", `${V}# Orders\n\n${BAR}`, 0], ...K.map((k) => [`plain, ${k} lines and a chart`, `${T}${lines(k)}${BAR}`, 0] as [string, string, number])];
const jobs = [...themes], fits: string[] = [];
await Promise.all([0, 1].map(async () => { for (let t; (t = jobs.shift()); ) {
  const own = build(S.map(([, md]) => md).join("\n\n---\n\n"), t, "en", data), p = await b.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" });
  await show(p, process.env.OLD ? before(own) : own, "?mode=present"); await p.addStyleTag({ content: "@media all{*,*::before,*::after{transition:none!important;animation:none!important}.wd-rv{opacity:1!important;transform:none!important}}" }); await p.waitForTimeout(400);
  const { below, long } = await p.evaluate(() => ({ below: (window as any).webdeck.unfit().filter((u: any) => u.below).map((u: any) => u.slide) as number[], long: [...document.querySelectorAll(".slide")].flatMap((s, i) => (s.matches(".wd-long") ? [i + 1] : [])) })), first = (c: string) => K.find((k) => below.includes(S.findIndex(([n]) => n === `${c}, ${k} lines and a chart`) + 1)) ?? "more than 6";
  fits.push(`${t}: centred ${first("centred")}, plain ${first("plain")}, two charts ${below.includes(S.findIndex(([n]) => n === "centred, two charts") + 1) ? "do not fit" : "fit"}`);
  check(`${t} | what scrolls when presented is what is said not to fit`, below.join() === long.join(), [below, long]);
  for (const [view, w, h] of [["present", 1280, 720], ["web", 1366, 768], ["phone", 390, 844], ["paper", 1280, 720]] as const) {
    const print = view === "paper"; await p.setViewportSize({ width: w, height: h }); await p.emulateMedia({ media: print ? "print" : null });
    await p.evaluate(([m, print]) => { (window as any).webdeck.setMode(m); if (print) dispatchEvent(new Event("beforeprint")); }, [view === "present" ? "present" : print ? "read" : "web", print] as const); await p.waitForTimeout(400);
    const width = (n: number) => p.evaluate((n) => [...document.querySelectorAll<HTMLElement>(`.slide[data-index="${n}"]`)].flatMap((s) => (s.offsetHeight ? [...s.querySelectorAll<HTMLElement>(".wd-chart")].map((c) => c.offsetWidth) : [])), n), plain = [(await width(1))[0], (await width(2))[0]];
    for (const [i, [name, , kind]] of S.entries()) {
      const m = await p.evaluate(measure, { n: i + 1, print, phone: view === "phone" }), said = m.wrong.filter((x) => { const n = /^column 1: (\d+) letters on paper, (\d+)/.exec(x); /* a table has its head again on each sheet: "2026" */ return !(kind && n && +n[1] - +n[2] === 4 * (m.sheets - 1)); }).filter((x) => view !== "phone" || !/chart passes/.test(x)), is = await width(i + 1);
      // the web page of one theme keeps room at the side of a centred slide, before and now
      if (view === "present" || print) if (is.some((x) => x < plain[kind] - 1)) said.push(`the chart is ${is} wide, and ${plain[kind]} on a normal slide`);
      if (print && m.sheets > 1 !== below.includes(i + 1)) said.push(`${m.sheets} sheets, and ${below.includes(i + 1) ? "" : "not "}said not to fit`);
      check(`${t} | ${view} | ${name}`, !said.length, said.slice(0, 3).join("; "));
    }
    if (print) await p.evaluate(() => dispatchEvent(new Event("afterprint")));
  }
  await p.close();
} }));
await b.close(); console.log("lines of text from which a chart no longer fits:\n  " + fits.sort().join("\n  ")); done(themes.length * (1 + S.length * 4));
