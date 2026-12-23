// The notice of an update, view-only and the watermark. Run on both trees.
import { base, check, database, done, launch, note, plan, seed, shots, signIn, slides } from "./lib.mjs";
plan(9); const sql = await database();
const b = await launch();
await sql.query("insert into users (id,email,name,password_hash,email_verified,lang) select 'u2','viewer@example.com','Viewer Two',password_hash,now(),'en' from users where id='u1' on conflict do nothing");
await sql.query("insert into members (id,org_id,user_id,role) values ('m2','o1','u2','rep') on conflict do nothing");
await sql.query("update decks set visibility='org' where id=$1", [seed.plain.id]);
await sql.query(`update orgs set settings = coalesce(settings,'{}'::jsonb) || '{"docDefaults":{"watermark":true}}'::jsonb where id='o1'`);
{
  const c = await b.newContext({ viewport: { width: 1366, height: 900 }, locale: "en-US" }), p = await c.newPage(); let sent = 0;
  await p.route("**/p/*", async (r) => { const a = await r.fetch(), t = await a.text(); await r.fulfill({ response: a, body: t.replaceAll('"pollMs":60000', '"pollMs":1200') }); });
  p.on("request", (r) => { if (r.url().endsWith("/version")) sent++; });
  await p.goto(`${base}/p/${seed.plain.slug}`); const f = await slides(p); await p.waitForTimeout(1800);
  check("no update notice while nothing changed", sent > 0 && !(await p.locator("#wd-update").count()));
  const old = (await sql.query("update publications set version=version+1 where slug=$1 returning version", [seed.plain.slug])).rows[0].version;
  await p.locator("#wd-update").waitFor({ timeout: 45000 }).catch(() => {});
  check("update notice shows above the slides", await p.locator("#wd-update").isVisible(), await p.locator("#wd-update").textContent().catch(() => ""));
  await p.screenshot({ path: `${shots}/update.png` });
  await Promise.all([p.waitForNavigation({ timeout: 45000 }), p.locator("#wd-update button").click()]); await slides(p); await p.waitForTimeout(1800);
  check("its button loads the new version", !(await p.locator("#wd-update").count()));
  await sql.query("update publications set version=$2 where slug=$1", [seed.plain.slug, old - 1]); await c.close();
}
{
  const c = await b.newContext({ viewport: { width: 1366, height: 900 }, locale: "en-US" }), p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await signIn(c, "viewer@example.com");
  await p.goto(`${base}/api/decks/${seed.plain.id}/preview`); const f = await slides(p); await p.waitForTimeout(800);
  const guard = () => f.evaluate(() => { const go = (t) => !document.body.dispatchEvent(new Event(t, { bubbles: true, cancelable: true })); return { copy: go("copy"), menu: go("contextmenu"), select: getComputedStyle(document.body).userSelect }; });
  let g = await guard(); check("view only: copying, the menu and selecting are stopped in the preview", g.copy && g.menu && g.select === "none", g);
  check("the watermark is drawn over the preview", (await f.locator(".wd-watermark text").textContent()).includes("Viewer Two"));
  check("printing prints nothing", (await p.emulateMedia({ media: "print" }), await f.evaluate(() => getComputedStyle(document.body).display)) === "none"); await p.emulateMedia({ media: null });
  await p.screenshot({ path: `${shots}/watermark.png` });
  const d = await c.request.get(`${base}/api/decks/${seed.plain.id}/preview?download=1`); check("downloading is refused", d.status() === 403, d.status());
  await p.goto(`${base}/slides/${seed.plain.id}`); const h = await p.waitForSelector("iframe[title=preview]"); await p.waitForTimeout(2000); const s = await h.contentFrame();
  const sg = await s.evaluate(() => { const go = (t) => !document.body.dispatchEvent(new Event(t, { bubbles: true, cancelable: true })); return { copy: go("copy"), menu: go("contextmenu"), select: getComputedStyle(document.body).userSelect }; });
  check("view only in the studio", sg.copy && sg.menu && sg.select === "none", sg); check("the watermark is over the studio's slides", await p.locator("[data-watermark]").count() > 0);
  await p.screenshot({ path: `${shots}/studio-viewonly.png` }); note("page errors", errs);
}
await sql.query("update orgs set settings = settings - 'docDefaults' where id='o1'"); await sql.end(); await done(b);
