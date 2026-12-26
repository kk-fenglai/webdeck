// Temporary: presenting code, columns and a table whose text only just fits: is the theme's page number covered? Pictures, and what the box does.  number.mts <folder>
import { build, launch, show, THEMES } from "./lib.mts";
const out = process.argv[2], b = await launch();
const kinds: Record<string, (n: number) => string> = {
  code: (n) => `## Code\n\n\`\`\`\n${Array.from({ length: n }, (_, i) => `line ${i + 1} of the code`).join("\n")}\n\`\`\``,
  columns: (n) => `<!-- .class: split -->\n\n## Columns\n\n### A\n\n${Array.from({ length: n }, (_, i) => `- a${i} point`).join("\n")}\n\n### B\n\n${Array.from({ length: n }, (_, i) => `- b${i} point`).join("\n")}`,
};
for (const theme of THEMES) for (const [kind, md] of Object.entries(kinds)) {
  const p = await b.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" }), sizes = Array.from({ length: 26 }, (_, i) => i + 3);
  await show(p, build(["# Cover", ...sizes.map(md)].join("\n\n---\n\n"), theme, "en"), "?mode=present"); await p.waitForTimeout(500);
  const unfit = await p.evaluate(() => (window as any).webdeck.unfit().map((u: any) => u.slide) as number[]), last = sizes.findLastIndex((_, i) => !unfit.includes(i + 2)) + 2;
  const said = await p.evaluate((n) => { (window as any).webdeck.go(n); const s = document.querySelector(".wd-active")!, foot = 720 - (parseFloat(getComputedStyle(s).getPropertyValue("--wd-foot")) || 46); return { foot, boxes: [...s.querySelectorAll("pre,.col")].filter((e) => { const c = getComputedStyle(e); return !/, 0\)$|^transparent$/.test(c.backgroundColor) || parseFloat(c.borderLeftWidth); }).map((e) => `${e.tagName}.${e.className} ends at ${Math.round(e.getBoundingClientRect().bottom)}`) }; }, last);
  await p.waitForTimeout(500);
  if (said.boxes.some((x) => +x.split(" ").at(-1)! > said.foot + 1)) await p.screenshot({ path: `${out}/present-just-fits-${kind}-${theme}.png` });
  console.log(theme, kind, `${sizes[last - 2]} lines, footer from ${said.foot}:`, said.boxes.join(", ") || "no box"); await p.close();
}
await b.close();
