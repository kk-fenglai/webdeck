// Temporary: every letter of long code on slides without columns, in every theme: presented, as a web page, on a phone, on paper, and in Chromium in the PDF.
//   flat.mts <chromium|firefox|webkit> [theme ...]   OLD=1: the runtime before, which must fail
import { getDocumentProxy } from "unpdf";
import { before, build, check, done, launch, show, THEMES, type Engine } from "./lib.mts";
import { data, fence, line, many, PIC } from "./decks.mts";
import { measure } from "./measure.mts";
const [engine, ...named] = process.argv.slice(2), themes = named.length ? named : THEMES, b = await launch(engine as Engine), C = "<!-- .class: center -->\n\n", T = "## The request\n\n", q = (s: string, p: string) => s.split("\n").map((l) => p + l).join("\n");
const INDENT = fence(["const quote = {", `\turl: "https://www.example.com/${"catalogue_2027/".repeat(8)}",`, `    query: "${"series=HX-200&currency=USD&".repeat(5)}",`, "};"]), MANY = fence(many(14, line, 30));
const S: [string, string, string[]][] = [
  ["plain", `${T}Text\n\n${fence([line(1)])}\n\n- one`, [line(1)]], ["plain, indented", `${T}${INDENT}`, []], ["under a picture", `${T}${PIC}\n\n${fence([line(2)])}`, [line(2)]],
  ["in a list", `${T}- one\n\n${q(fence([line(3)]), "  ")}\n- two`, [line(3)]], ["in a quote", `${T}> Said\n>\n${q(fence([line(4)]), "> ")}`, [line(4)]],
  ["centred", `${C}${T}Text\n\n${fence([line(5)])}`, [line(5)]], ["centred, indented", `${C}${T}${INDENT}`, []], ["centred, in a quote", `${C}${T}> Said\n>\n${q(fence([line(6)]), "> ")}`, [line(6)]], ["centred, in a list", `${C}${T}- one\n\n${q(fence([line(7)]), "  ")}`, [line(7)]],
  ["cover", `<!-- .class: cover -->\n\n# The request\n\n${fence([line(8)])}`, [line(8)]], ["too high", `${T}${MANY}\n\nAfter it`, many(14, line, 30)], ["centred, too high", `${C}${T}${MANY}\n\nAfter it`, many(14, line, 30)],
];
const HIGH = 2, jobs = [...themes], FIT = S.length - HIGH;
await Promise.all([0, 1].map(async () => { for (let t; (t = jobs.shift()); ) {
  const own = build(S.map(([, md]) => md).join("\n\n---\n\n"), t, "en", data), p = await b.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" });
  await show(p, process.env.OLD ? before(own) : own, "?mode=present"); await p.addStyleTag({ content: "@media all{*,*::before,*::after{transition:none!important;animation:none!important}.wd-rv{opacity:1!important;transform:none!important}}" }); await p.waitForTimeout(400);
  const u: any[] = await p.evaluate(() => (window as any).webdeck.unfit());
  check(`${t} | nothing is said to be too wide`, !u.some((x) => x.wide), u);
  check(`${t} | what is too high is said not to fit`, u.filter((x) => x.slide > FIT && x.below).length === HIGH, u);
  for (const [view, w, h] of [["present", 1280, 720], ["web", 1366, 768], ["phone", 390, 844], ["paper", 1280, 720]] as const) {
    const print = view === "paper"; await p.setViewportSize({ width: w, height: h }); await p.emulateMedia({ media: print ? "print" : null });
    await p.evaluate(([m, print]) => { (window as any).webdeck.setMode(m); if (print) dispatchEvent(new Event("beforeprint")); }, [view === "present" ? "present" : print ? "read" : "web", print] as const); await p.waitForTimeout(400);
    for (const [i, [name]] of S.entries()) { const m = await p.evaluate(measure, { n: i + 1, print, phone: view === "phone" }), said = [...m.wrong]; if (print && i >= FIT && m.sheets < 2) said.push("one sheet only"); check(`${t} | ${view} | ${name}`, !said.length, said.slice(0, 3).join("; ")); }
    if (!print) { const bad = view === "present" ? [] : await p.evaluate(() => [...document.querySelectorAll(".slide:not(.wd-page) pre")].flatMap((e, i) => { const s = getSelection()!; s.selectAllChildren(e); const got = s.toString().trimEnd(), want = e.textContent!.trimEnd(); return got === want ? [] : [[i, got.slice(0, 90), want.slice(0, 90)]]; })); check(`${t} | ${view} | copied, it is what was written`, !bad.length, bad.slice(0, 2)); }
    if (print) await p.evaluate(() => dispatchEvent(new Event("afterprint")));
  }
  if (engine === "chromium") {
    await p.emulateMedia({ media: null }); const doc = await getDocumentProxy(new Uint8Array(await p.pdf({ width: "1280px", height: "720px", printBackground: true, preferCSSPageSize: true }))); let all = "", out = 0;
    for (let n = 1; n <= doc.numPages; n++) { const g = await doc.getPage(n), v = g.getViewport({ scale: 1 }); const items = ((await g.getTextContent()).items as any[]).filter((i) => i.str?.trim()); for (const i of items) if (!(/^(0\d|1[0-2])$/.test(i.str.trim()) && [items[0], items.at(-1)].includes(i))) { all += i.str.replace(/\s/g, ""); if (i.transform[4] < 0 || i.transform[4] + i.width > v.width + 1 || i.transform[5] < 0) out++; } }
    // a page number of the theme may stand between two halves of a line
    let from = 0; const lost = S.flatMap(([, , l]) => l).filter((l) => { const parts = l.replace(/\s/g, "").match(/.{1,12}/g)!; for (const x of parts) { const at = all.indexOf(x, from); if (at >= 0 && at - from < 400) { from = at + x.length; continue; } let k = 0; while (k < x.length) { const y = all.indexOf(x[k], from); if (y < 0) return true; from = y + 1; k++; } } return false; });
    check(`${t} | PDF | every letter, none past the sides`, !lost.length && !out, { lost: lost.slice(0, 2), out });
  }
  await p.close();
} }));
await b.close(); done(themes.length * (2 + S.length * 4 + 3 + (engine === "chromium" ? 1 : 0)));
