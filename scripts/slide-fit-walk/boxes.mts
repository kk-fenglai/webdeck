// Temporary: boxes with a background or a frame that reach into the footer, on paper and presented.  OLD=1 boxes.mts [theme ...]
import { before, build, done, launch, show, check, THEMES } from "./lib.mts";
import { deck } from "./decks.mts";
const themes = process.argv.length > 2 ? process.argv.slice(2) : THEMES, b = await launch(), queue = [...themes];
const li = (n: number) => Array.from({ length: n }, (_, i) => `- p${i}; point`).join("\n");
const kinds: Record<string, (n: number) => string> = {
  code: (n) => `## T\n\n\`\`\`\n${Array.from({ length: n + 6 }, (_, i) => `p${i}; line`).join("\n")}\n\`\`\``,
  split: (n) => `<!-- .class: split -->\n\n## T\n\n### A\n\n${li(n)}\n\n### B\n\n${li(n)}`,
  table: (n) => `## T\n\n| a | b |\n| --- | --- |\n${Array.from({ length: n }, (_, i) => `| p${i}; | x |`).join("\n")}`,
  quote: (n) => `## T\n\n${Array.from({ length: n }, (_, i) => `> p${i}; words that are quoted  `).join("\n")}`,
};
const names = Object.keys(kinds), SIZES = Array.from({ length: 13 }, (_, i) => i + 4), md = deck(names.flatMap((k) => SIZES.map((n) => kinds[k](n))), false);
await Promise.all([0, 1].map(async () => { for (let theme; (theme = queue.shift()); ) {
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } }), html = build(md, theme, "en"); await p.addInitScript("window.__name = (f) => f"); await show(p, process.env.OLD ? before(html) : html);
  for (const form of ["paper", "present"]) {
    if (form === "paper") { await p.emulateMedia({ media: "print" }); await p.evaluate(() => { (window as any).webdeck.setMode("read"); dispatchEvent(new Event("beforeprint")); }); }
    else { await p.evaluate(() => dispatchEvent(new Event("afterprint"))); await p.emulateMedia({ media: null }); await p.evaluate(() => (window as any).webdeck.setMode("present")); await p.waitForTimeout(400); }
    const got = await p.evaluate(({ names, per, form }) => [...document.querySelectorAll<HTMLElement>(".slide")].filter((s) => s.offsetHeight && !(form === "present" && s.classList.contains("wd-long"))).flatMap((s) => {
      const i = +s.dataset.index! - 2, kind = names[Math.floor(i / per)]; if (i < 0 || !kind) return [];
      const y = s.getBoundingClientRect(), tops = ["::before", "::after"].map((e) => getComputedStyle(s, e)).filter((c) => c.content !== "none" && c.display !== "none" && c.position === "absolute" && parseFloat(c.top) > 360).map((c) => parseFloat(c.top)), foot = 720 - (parseFloat(getComputedStyle(s).getPropertyValue("--wd-foot")) || 46);
      const boxes = [...s.querySelectorAll<HTMLElement>("*")].filter((e) => { const c = getComputedStyle(e); return e.offsetHeight && (!/, 0\)$|transparent/.test(c.backgroundColor) || c.backgroundImage !== "none" || parseFloat(c.borderLeftWidth) > 0); });
      const low = boxes.map((e) => ({ e: e.tagName + "." + e.className, b: Math.round(e.getBoundingClientRect().bottom - y.top - (parseFloat(/inset\(0px 0px ([\d.]+)/.exec(getComputedStyle(e.closest("table") ?? e).clipPath)?.[1] ?? "0"))) })).sort((a, b) => b.b - a.b)[0];
      const text = [...s.querySelectorAll("pre")].some((e) => { const r = document.createRange(); r.selectNodeContents(e.querySelector("code") ?? e); return r.getBoundingClientRect().bottom > e.getBoundingClientRect().bottom + 6; });
      return [{ kind, n: i % per + 4, page: s.classList.contains("wd-page"), low, foot, tops, hidden: text }];
    }), { names, per: SIZES.length, form });
    for (const kind of names) {
      const of = got.filter((g) => g.kind === kind), over = of.filter((g) => g.low && g.low.b > g.foot + 1), worst = over.sort((a, b) => b.low.b - a.low.b)[0];
      check(`${theme} ${form} ${kind}`, !over.length && !of.some((g) => g.hidden), worst ? `${over.length} slides (${over.filter((g) => !g.page).length} not paged), lowest ${worst.low.e} ${worst.low.b}, foot ${worst.foot}, footer from ${worst.tops}` : `code hidden in its box: ${of.filter((g) => g.hidden).map((g) => g.n)}`);
    }
  }
  if (process.env.SHOT && theme === "emerald-editorial") { const n = await p.evaluate(() => [...document.querySelectorAll(".slide")].findIndex((s) => { const e = s.querySelector("pre"); return e && !s.classList.contains("wd-long") && s.nextElementSibling!.classList.contains("wd-long"); }) + 1); await p.setViewportSize({ width: 1280, height: 720 }); await p.evaluate((n) => (window as any).webdeck.go(n), n); await p.waitForTimeout(700); await p.screenshot({ path: process.env.SHOT }); }
  await p.close();
} }));
await b.close(); done(themes.length * names.length * 2);
