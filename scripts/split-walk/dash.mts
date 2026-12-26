// Temporary: how the lines of a chart and their samples in the legend are dashed, read from the pixels along each.  dash.mts <browser> <theme ...>
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { Page } from "playwright-core";
import { build, check, done, launch, show, type Engine } from "./lib.mts";
import { data, split } from "./decks.mts";
const engine = process.argv[2] as Engine, b = await launch(engine), K = 4, WANT = [[], [8, 5], [2, 5], [14, 4, 2, 4]];
const long = { ...(data.charts as any).line4, key: "long" }; long.series = long.series.map((s: any, i: number) => ({ ...s, name: ["North America and Canada", "Southern Europe and the islands", "East", "Dealers in West Africa"][i] })); (data.charts as any).long = long;
const S = [["plain", "## Orders\n\n{{chart:line4}}"], ["center", "<!-- .class: center -->\n\n## Orders\n\n{{chart:line4}}"], ["cover", "<!-- .class: cover -->\n\n## Orders\n\n{{chart:line4}}"], ["split", split("- one", "{{chart:line4}}")], ["long names", "## Orders\n\n{{chart:long}}"]];
/** Lengths of what is painted and what is not, in units of the drawing, from `a` to `c`. */
const runs = (p: Page, png: Buffer, blank: Buffer, a: number[], c: number[], unit: number, k: number) => p.evaluate(async ({ pngs, a, c, unit, k }) => {
  const [A, B] = await Promise.all(pngs.map(async (x) => { const i = new Image(); i.src = `data:image/png;base64,${x}`; await i.decode(); const q = document.createElement("canvas"); q.width = i.width; q.height = i.height; const g = q.getContext("2d")!; g.drawImage(i, 0, 0); return g.getImageData(0, 0, q.width, q.height); }));
  const len = Math.hypot(c[0] - a[0], c[1] - a[1]) * k, on: number[] = [];
  for (let t = 1.5; t < len; t++) { let d = 0; for (const off of [-1, 0, 1]) { const x = Math.round(a[0] * k + ((c[0] - a[0]) * k * t) / len + off * 0), y = Math.round(a[1] * k + ((c[1] - a[1]) * k * t) / len + off), j = (y * A.width + x) * 4; d = Math.max(d, Math.abs(A.data[j] - B.data[j]) + Math.abs(A.data[j + 1] - B.data[j + 1]) + Math.abs(A.data[j + 2] - B.data[j + 2])); } on.push(d); }
  const half = Math.max(...on) / 2, out: number[] = []; let was = true, n = 0;
  if (half < 20) return []; for (const d of on) { if (d > half === was) n++; else { out.push(n); was = !was; n = 1; } } if (was || n > k) out.push(n);
  return out.map((v) => +(v / k / unit).toFixed(1));
}, { pngs: [png, blank].map((x) => x.toString("base64")), a, c, unit, k });
/** Are these the dashes wanted: every length but the last, which the end cuts. A drawing may stand up to a pixel of the page away, so the first has that much room. */
const same = (got: number[], want: number[], enough: number, unit: number) => want.length ? got.length > enough && got.slice(0, -1).every((v, i) => Math.abs(v - want[i % want.length]) <= 1.3 + (i ? 0 : 1 / unit)) : got.length === 1;
/** The page once it stands still: two pictures in a row are the same. */
const still = async (p: Page, clip: any) => { let was = await p.screenshot({ clip }); for (let i = 0; i < 12; i++) { await p.waitForTimeout(60); const now = await p.screenshot({ clip }); if (now.equals(was)) return now; was = now; } throw new Error("the page does not stand still"); };
let want = 0; const is = (n: string, ok: unknown, said: unknown) => { want++; check(n, ok, said); };
/** Where line `i` starts and ends, and its sample, seen from `from`. */
const places = (p: Page, slide: number, i: number, from: string | null) => p.evaluate(({ slide, i, from }) => {
  const s = [...document.querySelectorAll<HTMLElement>(`.slide[data-index="${slide + 1}"]`)].find((x) => x.offsetHeight)!, svg = [...s.querySelectorAll<SVGSVGElement>(".wd-chart svg")].find((x) => x.getClientRects().length)!, o = from ? s.getBoundingClientRect() : { x: 0, y: 0 };
  const line = svg.querySelectorAll("polyline")[i], key = svg.querySelectorAll<SVGLineElement>("line[style*='--wd-chart']")[i], at = (e: SVGGraphicsElement, x: number, y: number) => { const q = new DOMPoint(x, y).matrixTransform(e.getScreenCTM()!); return [q.x - o.x, q.y - o.y]; };
  return { line: [...line.points].map((q) => at(line, q.x, q.y)), key: [at(key, key.x1.baseVal.value, key.y1.baseVal.value), at(key, key.x2.baseVal.value, key.y2.baseVal.value)], unit: svg.getScreenCTM()!.a, phone: svg.matches(".wd-phone") };
}, { slide, i, from });
const only = (p: Page, i: number) => p.evaluate((i) => { for (const svg of document.querySelectorAll(".wd-chart svg")) { svg.querySelectorAll<SVGElement>("polyline").forEach((e, n) => (e.style.visibility = n === i ? "" : "hidden")); svg.querySelectorAll<SVGElement>("line[style*='--wd-chart']").forEach((e, n) => (e.style.visibility = n === i ? "" : "hidden")); svg.querySelectorAll<SVGElement>("circle,text").forEach((e) => (e.style.visibility = "hidden")); } }, i);
await Promise.all(process.argv.slice(3).map(async (theme) => {
  const html = build(S.map(([, md]) => md).join("\n\n---\n\n"), theme, "en", data);
  for (const [form, width, motion] of [["presented", 1280, "no-preference"], ["paper", 1280, "no-preference"], ["web page", 1366, "no-preference"], ["phone", 390, "no-preference"], ["web page, reduced motion", 1366, "reduce"]] as const) {
    const p = await b.newPage({ viewport: { width, height: 844 }, deviceScaleFactor: K, reducedMotion: motion }); await show(p, html, form === "presented" ? "?mode=present" : "");
    if (form === "paper") { await p.emulateMedia({ media: "print" }); await p.evaluate(() => { (window as any).webdeck.setMode("read"); dispatchEvent(new Event("beforeprint")); }); }
    for (const [n, [name]] of S.entries()) {
      if (form === "presented") await p.evaluate((n) => (window as any).webdeck.go(n + 1), n);
      else await p.evaluate((n) => { const s = [...document.querySelectorAll<HTMLElement>(`.slide[data-index="${n + 1}"]`)].find((x) => x.offsetHeight)!; [...s.querySelectorAll(".wd-chart svg")].find((x) => x.getClientRects().length)!.scrollIntoView({ block: "center", behavior: "instant" }); }, n);
      await p.waitForTimeout(form.includes("reduced") || form === "paper" ? 300 : 2300); // the lines are drawn in 1.6 s
      const legend = await p.evaluate((n) => { const s = [...document.querySelectorAll<HTMLElement>(`.slide[data-index="${n + 1}"]`)].find((x) => x.offsetHeight)!, svg = [...s.querySelectorAll<SVGSVGElement>(".wd-chart svg")].find((x) => x.getClientRects().length)!, v = svg.viewBox.baseVal;
        const keys = [...svg.querySelectorAll<SVGLineElement>("line[style*='--wd-chart']")], top = Math.min(...keys.map((k) => k.y1.baseVal.value)) - 14, names = [...svg.querySelectorAll<SVGTextElement>("text")].map((t) => t.getBBox()).filter((q) => q.y + q.height / 2 > top + 5);
        const boxes = [...names.map((q) => [q.x, q.y, q.x + q.width, q.y + q.height]), ...keys.map((k) => [k.x1.baseVal.value, k.y1.baseVal.value - 1, k.x2.baseVal.value, k.y1.baseVal.value + 1])];
        return { names: names.length, out: boxes.filter((q) => q[0] < -0.5 || q[2] > v.width + 0.5 || q[3] > v.height + 0.5).map((q) => q.map(Math.round)), meet: boxes.flatMap((a, i) => boxes.slice(i + 1).filter((c) => a[0] < c[2] && c[0] < a[2] && a[1] + 2 < c[3] && c[1] + 2 < a[3]).map((c) => [a, c].map((q) => q.map(Math.round)))) }; }, n);
      is(`${engine} ${theme} ${form}, ${name}: every name of the legend is in the drawing and none meets another`, legend.names >= 4 && !legend.out.length && !legend.meet.length, legend);
      const stand = () => p.evaluate((n) => { const s = [...document.querySelectorAll<HTMLElement>(`.slide[data-index="${n + 1}"]`)].find((x) => x.offsetHeight)!, svg = [...s.querySelectorAll(".wd-chart svg")].find((x) => x.getClientRects().length)!, q = svg.getBoundingClientRect(); return { x: q.x, y: q.y, right: q.right, bottom: q.bottom, whole: q.top >= 4 && q.bottom <= innerHeight - 4 }; }, n);
      await only(p, -1); let clip = { x: 0, y: 0, width: 0, height: 0 }, blank: Buffer | undefined; const said: string[] = [];
      for (let i = 0; !blank; i++) { // the page may move after it was scrolled: what was measured has to hold once the picture is taken
        const q = await stand(); if (!q.whole) { said.push(`at ${Math.round(q.y)}`); await p.evaluate((n) => { const s = [...document.querySelectorAll<HTMLElement>(`.slide[data-index="${n + 1}"]`)].find((x) => x.offsetHeight)!; [...s.querySelectorAll(".wd-chart svg")].find((x) => x.getClientRects().length)!.scrollIntoView({ block: "center", behavior: "instant" }); }, n); await p.waitForTimeout(200); }
        else { clip = { x: Math.max(0, Math.floor(q.x) - 4), y: Math.floor(q.y) - 4, width: 0, height: 0 }; clip.width = Math.min(await p.evaluate(() => innerWidth), Math.ceil(q.right) + 4) - clip.x; clip.height = Math.ceil(q.bottom) + 4 - clip.y; const shot = await still(p, clip), now = await stand(); if (JSON.stringify(now) === JSON.stringify(q)) blank = shot; else said.push(`from ${Math.round(q.y)} to ${Math.round(now.y)}`); }
        if (i > 9) throw new Error(`${theme} ${form} ${name}: the chart does not stand still: ${said}`);
      }
      if (said.length) console.log(`N ${engine} ${theme} ${form} ${name}: the page moved: ${said}`);
      const off = (q: number[]) => [q[0] - clip.x, q[1] - clip.y];
      for (let i = 0; i < 4; i++) {
        await only(p, i); await p.waitForTimeout(60); const png = await still(p, clip), at = await places(p, n, i, null), line = await runs(p, png, blank, off(at.line[0]), off(at.line[1]), at.unit, K), key = await runs(p, png, blank, off(at.key[0]), off(at.key[1]), at.unit, K);
        is(`${engine} ${theme} ${form}, ${name}, line ${i + 1}`, same(line, WANT[i], 5, at.unit), line); if (!same(line, WANT[i], 5, at.unit)) for (const [n2, x] of [["blank", blank], ["line", png]] as const) writeFileSync(`/tmp/shots/${engine} ${theme} ${form} ${name} ${i + 1} ${n2}.png`, x); is(`${engine} ${theme} ${form}, ${name}, sample ${i + 1}`, same(key, WANT[i], 2, at.unit), key);
        if (form === "phone" && !at.phone) is(`${theme} ${name}: a phone has its own drawing`, false, "");
      }
    }
    await p.close();
  }
  if (engine !== "chromium") return;
  // the PDF itself, as a printer would draw it
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } }), dir = mkdtempSync("/tmp/pdf-"); await show(p, html);
  const file = async (i: number) => { await only(p, i); writeFileSync(`${dir}/${i}.pdf`, await p.pdf({ width: "1280px", height: "720px", printBackground: true, preferCSSPageSize: true })); execFileSync("pdftoppm", ["-r", "288", "-png", `${dir}/${i}.pdf`, `${dir}/${i}`]); };
  for (const i of [-1, 0, 1, 2, 3]) await file(i);
  await p.emulateMedia({ media: "print" }); await p.evaluate(() => { (window as any).webdeck.setMode("read"); dispatchEvent(new Event("beforeprint")); }); await p.waitForTimeout(300);
  for (const [n, [name]] of S.entries()) for (let i = 0; i < 4; i++) {
    const at = await places(p, n, i, "slide"), png = (k: number) => readFileSync(`${dir}/${k}-${n + 1}.png`);
    const line = await runs(p, png(i), png(-1), at.line[0], at.line[1], at.unit, 3), key = await runs(p, png(i), png(-1), at.key[0], at.key[1], at.unit, 3);
    is(`PDF ${theme}, ${name}, line ${i + 1}`, same(line, WANT[i], 5, at.unit), line); is(`PDF ${theme}, ${name}, sample ${i + 1}`, same(key, WANT[i], 2, at.unit), key);
  }
  await p.close();
}));
await b.close(); console.log(`N ${engine}: ${want} lines and samples read`); done(want);
