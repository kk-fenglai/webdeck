// Temporary: centred slides and covers with a little too much on them, presented: as they were, with rule a (this branch) and with rule b (safe center).
//   top.mts <browser> [theme ...]   SHOW=1 names the slides.   OUT=<folder>: pictures of slides that were right and moved.
import { writeFileSync } from "node:fs";
import { before, build, check, done, launch, show, THEMES, type Engine } from "./lib.mts";
const [engine, ...named] = process.argv.slice(2), themes = named.length ? named : THEMES, f = (n: number, p = "") => `${p}\`\`\`\n${Array.from({ length: n }, (_, i) => `${p}line ${i + 1}`).join("\n")}\n${p}\`\`\``, PIC = "![](http://pic/900x360)", more = (n: number, g: (i: number) => string, by = "\n") => Array.from({ length: n }, (_, i) => g(i + 1)).join(by);
const K: Record<string, (n: number) => string> = { code: f, "quote+code": (n) => `> Said\n>\n${f(n, "> ")}`, "item+code": (n) => `- Point\n\n${f(n, "  ")}`, list: (n) => more(n, (i) => `- point ${i}`), text: (n) => more(n, (i) => `Every order ${i} is inspected.`, "\n\n"), table: (n) => `| A | B |\n| --- | --- |\n${more(n, (i) => `| HX ${i} | ${i} |`)}` };
const S = ["center", "cover"].flatMap((c) => ["", `${PIC}\n\n`].flatMap((m) => Object.entries(K).flatMap(([k, g]) => Array.from({ length: 14 }, (_, i) => ({ k: `${c}, ${m ? "picture+" : ""}${k} ${i + 1}`, md: `<!-- .class: ${c} -->\n\n${c === "cover" ? "#" : "##"} Terms\n\n${m}${g(i + 1)}` })))));
// room below the last line is no line: from its top such a slide fits
S.push(...["center", "cover"].flatMap((c) => [280, 330, 380].map((m) => ({ k: `${c}, room below ${m}`, md: `<!-- .class: ${c} -->\n\n## Terms\n\n<div style="margin-bottom:${m}px"><p>${"Every order is inspected.<br>".repeat(5)}</p></div>` }))));
const safe = (h: string) => h.replace(/justify-content: (center|flex-end)/g, "justify-content: safe $1");
type R = { at: string; top: number; low: number; hidden: number; bar: boolean; said: string | null };
const browser = await launch(engine as Engine), jobs = [...themes], sum: Record<string, any> = {};
await Promise.all([0, 1].map(async () => { for (let t; (t = jobs.shift()); ) {
  const now = build(S.map((s) => s.md).join("\n\n---\n\n"), t, "en"), was = before(now), res: Record<string, R[]> = {}, pages: any = {};
  for (const [name, html] of [["was", was], ["a", now], ["b", safe(was)]] as const) {
    const p = (pages[name] = await browser.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" })); await show(p, html, "?mode=present"); await p.waitForTimeout(700);
    res[name] = await p.evaluate(() => { const un = new Map((window as any).webdeck.unfit().filter((u: any) => u.below).map((u: any) => [u.slide, `${u.below.what}: ${u.below.text}`]));
      return [...document.querySelectorAll<HTMLElement>(".slide")].map((s, i) => { s.scrollTop = 0; const S = s.getBoundingClientRect(), g = document.createRange(), w = document.createTreeWalker(s, 4), at: number[] = [], long = s.matches(".wd-long"); let top = 0, low = 0, hidden = 0; const see = (r: DOMRect) => { at.push(Math.round(r.x), Math.round(r.y - S.y)); top = Math.min(top, r.top - S.top); low = Math.max(low, r.bottom - S.top - (long ? s.scrollHeight : 720)); };
        for (let n: any; (n = w.nextNode()); ) { if (!n.data.trim()) continue; g.selectNodeContents(n); for (const r of g.getClientRects()) { see(r); const pre = n.parentElement.closest("pre"); if (pre) hidden = Math.max(hidden, r.bottom - pre.getBoundingClientRect().bottom); } } for (const e of s.querySelectorAll("img")) see(e.getBoundingClientRect());
        return { at: at.join(), top: Math.round(top * 100) / 100, low: Math.round(low), hidden: Math.round(hidden), bar: long, said: (un.get(i + 1) as string) ?? null }; }); }) as R[];
  }
  const bad = (r: R) => r.top < -1 || r.low > 1 || r.hidden > 1, o: any = (sum[t] = { was: res.was.filter(bad).length });
  for (const k of ["a", "b"]) {
    const moved = S.map((_, i) => i).filter((i) => !bad(res.was[i]) && (res[k][i].at !== res.was[i].at || res[k][i].bar !== res.was[i].bar)), renamed = S.map((_, i) => i).filter((i) => !bad(res.was[i]) && !moved.includes(i) && res[k][i].said !== res.was[i].said), left = res[k].filter(bad).length, empty = res[k].filter((r) => r.said !== null && !/^(line|picture|chart): (\S|undefined$)/.test(r.said)).length, odd = res[k].filter((r) => r.bar !== (r.said !== null)).length;
    o[k] = `wrong ${left}, right ones that change ${moved.length} (${moved.filter((i) => res[k][i].bar && !res.was[i].bar).length} now scroll), other line named ${renamed.length}, mended without scrolling ${S.filter((_, i) => bad(res.was[i]) && !bad(res[k][i]) && !res[k][i].bar).length}, notice without a name ${empty}, scroll without notice ${odd}`;
    if (process.env.SHOW) { for (const [i, r] of res[k].entries()) if (bad(res.was[i])) console.log(`${t} ${k} ${S[i].k}: top ${res.was[i].top} -> ${r.top}, ${r.bar ? "scrolls" : "fits"}, ${r.said}`); for (const i of renamed.slice(0, 3)) console.log(`${t} ${k} NAMED ${S[i].k}: ${res.was[i].said} -> ${res[k][i].said}`); for (const i of moved) console.log(`${t} ${k} MOVED ${S[i].k} top ${res.was[i].top}`); }
    if (process.env.OUT && k === "b" && moved.length) for (const n of ["was", "b"]) { await pages[n].evaluate((i: number) => (window as any).webdeck.go(i), moved[0] + 1); await pages[n].waitForTimeout(400); writeFileSync(`${process.env.OUT}/b-moves-${t}-${n}.png`, await pages[n].screenshot()); }
    if (k === "a") { check(`${t}: nothing is off the screen, and what scrolls is named`, !left && !empty && !odd, o[k]); check(`${t}: slides that were right are as they were`, !moved.length, moved.map((i) => S[i].k).slice(0, 4)); }
  }
  // presented, a slide that was right looks as before, to the pixel
  if (process.env.PIX) { const right = S.map((_, i) => i).filter((i) => !bad(res.was[i])), other: number[] = [];
    for (const p of [pages.was, pages.a]) await p.addStyleTag({ content: "*,*::before,*::after{transition:none!important;animation:none!important}" });
    const shot = async (p: any, i: number, wait = 0) => { await p.evaluate((n: number) => (window as any).webdeck.go(n), i + 1); if (wait) await p.waitForTimeout(wait); return p.screenshot() as Promise<Buffer>; };
    for (const i of right) { let [x, y] = await Promise.all([shot(pages.was, i), shot(pages.a, i)]); if (!x.equals(y)) [x, y] = await Promise.all([shot(pages.was, i, 300), shot(pages.a, i, 300)]); if (!x.equals(y)) other.push(i); }
    console.log(`${t}: ${right.length} slides that were right, compared as pictures`); check(`${t}: they look the same`, right.length > 200 && !other.length, `${right.length}: ${other.length}, ${other.slice(0, 5).map((i) => S[i].k)}`); }
  for (const p of Object.values(pages) as any[]) await p.close();
} }));
await browser.close(); console.log(`${S.length} slides in each theme`); for (const t of themes) { console.log(`${t}: wrong before ${sum[t].was}\n   a: ${sum[t].a}\n   b: ${sum[t].b}`); } done(themes.length * (process.env.PIX ? 3 : 2));
