// Temporary: a link's real page, opened, left for another app, come back to and closed, many times over. Only logs every report that is refused or missing.
//   closing.mts <times> <browser>
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { company, type Link } from "./seed.mts";

const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const [times, engine] = process.argv.slice(2), N = Number(times), SITE = "http://localhost:3000";
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** The same script, with its reports sent as text. */
const TEXT = `{ const send = navigator.sendBeacon.bind(navigator); window.Blob = class { constructor(p) { this.text = p[0]; } }; navigator.sendBeacon = (u, b) => send(u, b.text); }`;
const hide = (is: boolean) => `Object.defineProperty(document, "hidden", { configurable: true, get: () => ${is} }); document.dispatchEvent(new Event("visibilitychange"))`;
type Report = { slug: string; status: number; body: string };

const browser = await web("playwright-core")[engine].launch();
await Promise.all(["blob", "text"].map(async (how) => {
  const c = await company(`closing-${engine}-${how}`, "en"), links: Link[] = [];
  // a link takes 200 new visits from one address in ten minutes
  for (let i = 0; i < Math.ceil(N / 100); i++) links.push(await c.link("slides", "open", `n${i}`));
  let next = 0, broke = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    const context = await browser.newContext();
    if (how === "text") await context.addInitScript(TEXT);
    await context.route((u: URL) => u.hostname !== "localhost", (r: { abort(): unknown }) => r.abort());
    const tab = await context.newPage();
    for (let i; (i = next++) < N;) {
      try {
        await tab.goto(`${SITE}/p/${links[Math.floor(i / 100)].slug}`, { waitUntil: "load", timeout: 20_000 });
        await pause(300);
        await tab.evaluate(hide(true));
        await pause(200);
        await tab.evaluate(hide(false));
        await pause(300);
        await tab.goto("about:blank");
      } catch (e) { broke++; console.log("broke off", String(e).slice(0, 200)); }
    }
    await pause(2_000);
    await context.close();
  }));
  const slugs = new Set(links.map((l) => l.slug)), all = (existsSync(process.env.BEACONS!) ? readFileSync(process.env.BEACONS!, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Report) : []).filter((r) => slugs.has(r.slug));
  const statuses: Record<string, number> = {};
  for (const r of all) statuses[r.status] = (statuses[r.status] ?? 0) + 1;
  console.log(`closing ${engine}, sent as ${how}: closed ${N - broke}, reports with a close ${all.filter((r) => r.body.includes('"t":"close"')).length}, all reports ${all.length}, by status ${JSON.stringify(statuses)}`);
  for (const r of all.filter((r) => r.status !== 200).slice(0, 10)) console.log(`refused ${r.status}: ${r.body.length} characters: ${r.body.slice(0, 80)} ... ${r.body.slice(-200)}`);
}));
await browser.close();
process.exit(0);
