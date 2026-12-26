// Temporary: is a slide ever empty after it is turned to?  VERSION=main|now blank.mts <engine>: fresh browsers, as in the walk two pages at once; what the page says and what the picture shows.
import { execFileSync } from "node:child_process";
import { build, launch, show, type Engine } from "./lib.mts";
import { RUNTIME_CSS, RUNTIME_JS } from "../../packages/deck/src/index.ts";
import { deck } from "./decks.mts";
const engine = process.argv[2] as Engine, git = (p: string) => execFileSync("git", ["show", `797f60f:${p}`], { encoding: "utf8" });
const li = (n: number) => Array.from({ length: n }, (_, i) => `- Point ${i + 1}: every order is inspected before it leaves the factory`).join("\n");
const md = deck([[2, 14], [14, 2], [2, 2]].map(([l, r]) => `<!-- .class: split -->\n\n## Terms\n\n### Left\n\n${li(l)}\n\n### Right\n\n${li(r)}`), false);
const total: Record<string, number[]> = {};
for (let round = 0; round < 1; round++) for (const version of process.env.FIRST === "main" ? ["main", "now"] : ["now", "main"]) {
  const b = await launch(engine);
  await Promise.all(["light", "dark"].map(async (theme) => {
    const now = build(md, theme, "en"), html = version === "now" ? now : now.replace(RUNTIME_JS, () => git("runtime/webdeck.js")).replace(RUNTIME_CSS, () => git("runtime/webdeck.css"));
    const p = await b.newPage({ viewport: { width: 1280, height: 720 } }); await show(p, html, "?mode=present"); await p.waitForTimeout(400);
    for (const n of [2, 3, 4]) {
      await p.evaluate((n) => (window as any).webdeck.go(n), n); const t0 = Date.now(), log: string[] = []; let seen = -1;
      while (Date.now() - t0 < 4000 && seen < 0) {
        const says = await p.evaluate(() => { const s = document.querySelector(".wd-active")!, c = getComputedStyle(s); return `${s.getAttribute("data-index")} opacity ${(+c.opacity).toFixed(2)} ${c.visibility} running ${document.getAnimations().length}`; });
        const pic = await p.screenshot({ clip: { x: 100, y: 60, width: 500, height: 260 } }); const at = Date.now() - t0;
        // an empty area makes a tiny file
        if (pic.length > 6000) seen = at; if (log.length < 40) log.push(`${at}ms ${pic.length}b ${says}`); await p.waitForTimeout(60);
      }
      (total[version] ??= []).push(seen);
      if (seen < 0 || seen > 900) console.log(`LATE ${version} round ${round} ${theme} slide ${n}: ${seen}`, log.filter((_, i) => i % 5 === 0 || i === log.length - 1).join(" | "));
    }
    await p.close();
  })); await b.close();
}
for (const [v, t] of Object.entries(total)) console.log(`${v}: text seen after ms ${t.join(" ")}`);
