// repro.mts <engine> <built> <runs> <delay ms between keys> [cpu slowdown]
import { launch, serve, type Engine } from "./serve.mts";
const [engine, built, runs, delay, slow] = process.argv.slice(2);
const b = await launch(engine as Engine); const { site, stop } = await serve(built, {});
const LINE = "合计 181,500元，含 13% 税";
let lost = 0;
for (let i = 0; i < +runs; i++) {
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  if (slow) await (await p.context().newCDPSession(p)).send("Emulation.setCPUThrottlingRate", { rate: +slow });
  await p.addInitScript(() => { (window as any).log = []; });
  await p.goto(`${site}/studio`);
  const f = p.frameLocator('iframe[title="preview"]');
  await f.locator("td", { hasText: "171,800元" }).waitFor();
  await p.evaluate(() => new MutationObserver(() => (window as any).log.push("srcdoc@" + (document.querySelector("iframe")!.contentDocument?.activeElement?.textContent ?? ""))).observe(document.querySelector("iframe")!, { attributes: true, attributeFilter: ["srcdoc"] }));
  await p.waitForTimeout(800);
  await f.locator("td", { hasText: "171,800元" }).click();
  await p.keyboard.press("ControlOrMeta+a"); await p.keyboard.type("181,500元", { delay: +delay });
  await f.locator("section.slide").nth(1).click({ position: { x: 5, y: 5 } });
  await p.waitForTimeout(1500);
  await f.locator("h2", { hasText: "三套设备" }).click();
  await p.keyboard.press("ControlOrMeta+a"); await p.keyboard.type(LINE, { delay: +delay });
  await f.locator("section.slide").nth(1).click({ position: { x: 5, y: 5 } });
  await p.waitForTimeout(1600);
  const r = await p.evaluate(() => ({ text: window.server.text.split("---")[1].trim().split("\n")[0], log: (window as any).log, state: document.querySelector("header [role=status]")?.textContent, cell: window.server.text.includes("181,500元 |") }));
  const ok = r.text === `## ${LINE}`; if (!ok) lost++;
  console.log(ok ? "ok" : "LOST", JSON.stringify(r)); await p.close();
}
console.log(`${engine} delay ${delay} slow ${slow ?? 1}: ${lost} lost of ${runs}`);
await b.close(); stop();
