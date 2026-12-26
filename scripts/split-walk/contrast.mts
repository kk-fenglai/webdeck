// Temporary: in every theme, how clearly each kind of small text stands out from what is behind it, and where the lines of a code box begin.
//   contrast.mts [theme ...]   OLD=1: the runtime and themes of BEFORE   CSS=<rule>: one change on top
import { build, before, launch, show, THEMES } from "./lib.mts";
import { data as d } from "./decks.mts";
import { execFileSync } from "node:child_process";
export const data = { ...d, charts: { ...d.charts, tab: { ...(d.charts as any).bar, key: "tab", type: "table", title: "Orders as a table" }, line: { ...(d.charts as any).bar, key: "line", type: "line", title: "Orders as a line" } } } as typeof d;
const named = process.argv.slice(2), themes = named.length ? named : THEMES, b = await launch();
const BODY = "### Heading\n\nText with `code`, **bold** and [a link](https://example.com) <span class=\"wd-src\">Source</span> <span class=\"wd-todo\">Open</span>\n\n- a point\n\n1. a step\n\n> A quote\n\n*A picture caption*\n\n<figure><figcaption>Figure caption</figcaption></figure>", CODE = "```\nfirst line\nsecond line\nthird line that goes on for as long as it takes to break, and then for some more words until it is really longer than any slide is wide\n```", CH = "{{chart:bar}}", TAB = "{{chart:tab}}", T = "| Head | Two |\n|---|---|\n| cell | cell |";
const kinds = { plain: "", center: "<!-- .class: center -->\n\n", cover: "<!-- .class: cover -->\n\n" }, S = [...Object.entries(kinds).flatMap(([k, c]) => [[k, `${c}${k === "cover" ? "#" : "##"} Title\n\n${BODY}`], [k, `${c}## Title\n\n${CH}`], [k, `${c}## Title\n\n${TAB}\n\n${T}`], [k, `${c}## Title\n\n${CODE}`]]), ["split", `<!-- .class: split -->\n\n## Title\n\n### A\n\n${CH}\n\n${CODE}\n\n### B\n\n${TAB}\n\n${T}\n\n> Quote`]] as [string, string][];
const git = (p: string) => execFileSync("git", ["show", `${process.env.BEFORE || "9a71190"}:${p}`], { encoding: "utf8" });
for (const t of themes) {
  let html = build(S.map((s) => s[1]).join("\n\n---\n\n"), t, "en", data); if (process.env.OLD) { html = before(html); }
  const p = await b.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" }); await show(p, html, "?mode=present"); await p.addStyleTag({ content: `@media all{*,*::before,*::after{transition:none!important;animation:none!important}.wd-rv{opacity:1!important;transform:none!important}} ${process.env.CSS ?? ""}` });
  for (const mode of ["present", "web"]) {
    await p.evaluate((m) => (window as any).webdeck.setMode(m), mode); await p.waitForTimeout(250);
    const found = await p.evaluate(async ({ kinds, mode }) => {
      const cv = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!; cv.canvas.width = cv.canvas.height = 1;
      const rgba = (c: string) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = "#000"; cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); const d = cv.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
      const over = (a: number[], b: number[]) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1), lum = (c: number[]) => { const [r, g, b] = c.map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const back = (e: Element | null): { c: number[]; image: boolean } => { const layers: number[][] = []; let image = false; for (; e; e = e.parentElement) { const s = getComputedStyle(e), c = rgba(s.backgroundColor); if (s.backgroundImage !== "none") image = true; if (c[3]) layers.push(c); if (c[3] === 1) break; } return { c: layers.reverse().reduce((b, a) => over(a, b), [255, 255, 255, 1]), image }; };
      const out: any[] = [], code: any[] = [], charts: any[] = [];
      for (const [i, s] of [...document.querySelectorAll<HTMLElement>(".slide")].entries()) {
        if (mode === "web") { s.scrollIntoView({ block: "center", behavior: "instant" }); for (let k = 0; k < 4; k++) await new Promise((r) => requestAnimationFrame(r)); await new Promise((r) => setTimeout(r, 60)); }
        const walk = document.createTreeWalker(s, 4), seen = new Set<string>();
        for (let n: any; (n = walk.nextNode()); ) { const e: Element = n.parentElement; if (!n.data.trim() || e.closest(".notes,.wd-more,.wd-swipe") || !e.getClientRects().length) continue;
          const chain: string[] = []; for (let x: Element | null = e; x && x !== s; x = x.parentElement) if (/^(P|LI|TH|TD|H\d|A|STRONG|EM|CODE|PRE|BLOCKQUOTE|FIGCAPTION|text|SPAN|FIGURE)$/.test(x.tagName)) chain.unshift(x.tagName.toLowerCase() + (x.className && typeof x.className === "string" ? "." + x.className.split(" ").filter((c) => /^wd-(src|todo|chart|table)/.test(c)).join(".") : "")); const name = chain.join(" ").replace(/\.(?= |$)/g, ""); if (seen.has(name)) continue; seen.add(name);
          const css = getComputedStyle(e), bg = back(e), svg = !!e.closest("svg"); let fg = rgba(svg ? (css.fill === "currentcolor" ? css.color : css.fill) : css.color); let op = 1; for (let x: Element | null = e; x && x !== s; x = x.parentElement) op *= +getComputedStyle(x).opacity; fg = [fg[0], fg[1], fg[2], fg[3] * op]; const a = lum(over(fg, bg.c)), b = lum(bg.c);
          out.push([kinds[i], name, +((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2), parseFloat(css.fontSize), bg.image ? "over a picture or gradient" : ""]); }
        for (const side of ["::after", "::before"]) { const css = getComputedStyle(s, side); if (/["\w]/.test(css.content) && css.content !== "none" && css.content !== '""' && css.content !== "normal") { const bg = back(s), fg = rgba(css.color), a = lum(over([fg[0], fg[1], fg[2], fg[3] * +css.opacity], bg.c)), b = lum(bg.c); out.push([kinds[i], `slide${side}`, +((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2), parseFloat(css.fontSize), bg.image ? "over a picture or gradient" : ""]); } }
        for (const c of s.querySelectorAll("pre code")) { const g = document.createRange(), t = c.firstChild as Text, z = s.getBoundingClientRect().width / s.offsetWidth || 1, x = (n: number) => { g.setStart(t, n); g.setEnd(t, n + 1); return g.getBoundingClientRect().left / z; }; const css = getComputedStyle(c); if (getComputedStyle(c.parentElement!).textAlign !== "center") code.push([kinds[i], +(x(0) - x(11)).toFixed(1), css.padding]); else code.push([kinds[i], "centred", css.padding]); }
        for (const f of s.querySelectorAll<HTMLElement>(".wd-chart")) charts.push([kinds[i], f.offsetWidth]);
      }
      return { out, code, charts };
    }, { kinds: S.map((s) => s[0]), mode });
    const low = found.out.filter((o: any) => o[2] < 4.5), key = (o: any) => `${o[0]} ${o[1]} ${o[2]} (${o[3]}px)${o[4] ? " " + o[4] : ""}`;
    console.log(`${t} ${mode} | low: ${[...new Set(low.map(key))].join("; ")}`);
    console.log(`${t} ${mode} | code: ${found.code.map((c: any) => c.join(" ")).join("; ")} | charts: ${found.charts.map((c: any) => c.join(" ")).join(", ")}`);
  }
  await p.close();
}
await b.close();
