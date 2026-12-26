// Temporary: slides before and now, side by side: presented, every sheet of paper, on a phone.  shots.mts <folder> <decks file> [theme ...]
import { writeFileSync } from "node:fs";
import type { Page } from "playwright-core";
import { before, build, launch, show } from "./lib.mts";
import { data } from "./decks.mts";
const [out, decks, ...named] = process.argv.slice(2), { SHOTS } = (await import(new URL(decks, import.meta.url).href)) as { SHOTS: Record<string, string> }, themes = named.length ? named : ["light", "emerald-editorial", "vellum"], b = await launch();
await Promise.all(themes.map(async (t) => { for (const [name, md] of Object.entries(SHOTS).filter(([n]) => !process.env.ONLY || process.env.ONLY.split(",").some((o) => n.startsWith(o)))) {
  const made = build(`# 开始\n\n---\n\n${md}`, t, process.env.LANG_OF ?? "en", data), html = process.env.STRICT ? made.replace("NARROW = 0.75", "NARROW = 0.999") : made, cells: { label: string; now: Buffer[]; w: number }[] = [["放映 1280 × 720", 620], ["PDF", 620], ["手机 390 宽", 300]].map(([label, w]) => ({ label: String(label), w: +w, now: [] })), sides = [];
  for (const h of [before(made), html]) {
    const p: Page = await b.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" }), own: Buffer[][] = [[], [], []]; await show(p, h, "?mode=present"); await p.addStyleTag({ content: "@media all{*,*::before,*::after{transition:none!important;animation:none!important}.wd-rv{opacity:1!important;transform:none!important}}" });
    await p.evaluate(() => (window as any).webdeck.go(2)); await p.waitForTimeout(400); own[0].push(await p.screenshot());
    await p.emulateMedia({ media: "print" }); await p.evaluate(() => { (window as any).webdeck.setMode("read"); dispatchEvent(new Event("beforeprint")); }); await p.waitForTimeout(200);
    for (const e of await p.$$('.slide[data-index="2"]')) if (await e.evaluate((x) => (x as HTMLElement).offsetHeight)) own[1].push(await e.screenshot());
    await p.evaluate(() => dispatchEvent(new Event("afterprint"))); await p.emulateMedia({ media: null }); await p.setViewportSize({ width: 390, height: 844 }); await p.evaluate(() => { (window as any).webdeck.setMode("web"); document.querySelectorAll(".wd-frame").forEach((f) => f.classList.add("wd-in")); (window as any).webdeck.go(2); }); await p.waitForTimeout(900); own[2].push(await p.screenshot());
    sides.push(own); await p.close();
  }
  const g = await b.newPage({ viewport: { width: 1300, height: 800 } }), img = (x: Buffer, w: number) => `<img style="width:${w}px;display:block;margin:0 0 8px;border:1px solid #777" src="data:image/png;base64,${x.toString("base64")}">`;
  await g.setContent(`<body style="margin:0;background:#fff;font:600 17px sans-serif"><div style="padding:8px 12px">${t}: ${name}</div><div style="display:grid;grid-template-columns:1fr 1fr;gap:6px 14px;padding:0 12px 12px">${["改前", "改后"].map((x) => `<div>${x}</div>`).join("")}${cells.map((c, i) => sides.map((s) => `<div><div style="font-weight:400;font-size:14px">${c.label}${i === 1 ? `，共 ${s[i].length} 张纸` : ""}</div>${s[i].map((x) => img(x, c.w)).join("")}</div>`).join("")).join("")}</div>`);
  await g.waitForTimeout(150); writeFileSync(`${out}/${t}-${name.replace(/[^a-z0-9\u4e00-\u9fff]+/gi, "-")}.png`, await g.screenshot({ fullPage: true })); await g.close();
} }));
await b.close();
