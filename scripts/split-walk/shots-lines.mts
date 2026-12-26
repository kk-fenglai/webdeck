// Temporary: the chart of lines of a theme before and now, close enough to read its legend.  shots-lines.mts <folder> <theme ...>
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { before, build, launch, show } from "./lib.mts";
import { data } from "./decks.mts";
const [out, ...themes] = process.argv.slice(2), b = await launch(), names = ["Presented", "PDF", "Phone, 390 wide", "Web page, 1366 wide"];
const four = (data.charts as any).line4; (data.charts as any).long = { ...four, key: "long", series: four.series.map((s: any, i: number) => ({ ...s, name: ["North America and Canada", "Southern Europe and the islands", "East", "Dealers in West Africa"][i] })) };
await Promise.all(themes.flatMap((t) => [[t, "line4", "lines"], [t, "long", "long-names"]]).map(async ([t, chartKey, file]) => {
  const now = build(`## Orders\n\n{{chart:${chartKey}}}`, t, "en", data), sides: string[][] = [];
  for (const html of [before(now), now]) {
    const p = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 }), own: Buffer[] = [], chart = () => p.locator(".wd-chart:visible").first(); await show(p, html, "?mode=present"); await p.waitForTimeout(600); own.push(await chart().screenshot());
    const dir = mkdtempSync("/tmp/pdf-"); await p.emulateMedia({ media: "print" }); await p.evaluate(() => { (window as any).webdeck.setMode("read"); dispatchEvent(new Event("beforeprint")); }); const q = await p.evaluate(() => { const s = [...document.querySelectorAll<HTMLElement>(".slide")].find((x) => x.offsetHeight)!.getBoundingClientRect(), c = [...document.querySelectorAll(".wd-chart")].find((x) => x.getClientRects().length)!.getBoundingClientRect(); return [c.x - s.x, c.y - s.y, c.width, c.height].map((v) => Math.round(v * 2)); });
    await p.evaluate(() => dispatchEvent(new Event("afterprint"))); writeFileSync(`${dir}/a.pdf`, await p.pdf({ width: "1280px", height: "720px", printBackground: true, preferCSSPageSize: true })); execFileSync("pdftoppm", ["-r", "192", "-x", `${q[0]}`, "-y", `${q[1]}`, "-W", `${q[2]}`, "-H", `${q[3]}`, "-png", "-singlefile", `${dir}/a.pdf`, `${dir}/a`]); own.push(readFileSync(`${dir}/a.png`));
    await p.emulateMedia({ media: null }); for (const width of [390, 1366]) { await p.setViewportSize({ width, height: 844 }); await p.evaluate(() => (window as any).webdeck.setMode("web")); await chart().scrollIntoViewIfNeeded(); await p.waitForTimeout(2300); own.push(await chart().screenshot()); }
    sides.push(own.map((x) => x.toString("base64"))); await p.close();
  }
  const g = await b.newPage({ viewport: { width: 1400, height: 800 } });
  await g.setContent(`<body style="margin:0;background:#fff;font:600 17px sans-serif"><div style="padding:8px 12px">${t}: ${file}</div><div style="display:grid;grid-template-columns:1fr 1fr;gap:8px 14px;padding:0 12px 12px"><div>Before</div><div>Now</div>${names.map((n, i) => sides.map((s) => `<div><div style="font-weight:400;font-size:14px">${n}</div><img style="width:${i === 2 ? 420 : 680}px;display:block;border:1px solid #777" src="data:image/png;base64,${s[i]}"></div>`).join("")).join("")}</div>`);
  await g.waitForTimeout(200); writeFileSync(`${out}/${t}-${file}.png`, await g.screenshot({ fullPage: true })); await g.close();
}));
await b.close();
