import { launch, serve } from "./serve.mts";
const b = await launch("chromium"), { site, stop } = await serve(process.argv[2], {});
for (let i = 0; i < 6; i++) {
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  await p.goto(`${site}/studio`); const f = p.frameLocator('iframe[title="preview"]'); await f.locator("h2", { hasText: "三套" }).click(); await p.keyboard.press("ControlOrMeta+a");
  await p.keyboard.type("合计 181,5"); await p.waitForTimeout(1100); await p.keyboard.type("多余的字"); await p.waitForTimeout(i * 50);
  await p.keyboard.press("ControlOrMeta+z");
  const out: string[] = [];
  for (const c of "00元，含 13% 税") { await p.keyboard.type(c); out.push(await p.evaluate(() => { const d = document.querySelector("iframe")!.contentDocument!, s = d.getSelection()!, h = d.activeElement!; const r = d.createRange(); r.setStart(h, 0); r.setEnd(s.focusNode!, s.focusOffset); return `${h.tagName} ${JSON.stringify(h.textContent)}@${r.toString().length}`; })); }
  console.log(out.join("\n"), "\n---"); await p.close();
}
await b.close(); stop();
