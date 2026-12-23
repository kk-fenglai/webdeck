// Shared by the checks in this folder. Each script says how many checks it has; one that did not run counts as a failure.
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename } from "node:path";
const req = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const pw = req("playwright-core");
export const pg = req("pg");
export const W = process.env.WALK;
export const which = process.env.WHICH ?? "new";
export const BASES = { new: "http://localhost:3100", old: "http://localhost:3200" };
export const base = BASES[which];
export const seed = JSON.parse(readFileSync(`${W}/seed.json`, "utf8"));
export const shots = `${W}/shots-${which}`; mkdirSync(shots, { recursive: true });

let planned = null, ran = 0, passed = 0;
export const plan = (n) => { planned = n; };
export const check = (name, ok, detail = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail !== "" ? ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`); };
/** An isolation check. The code from before has to fail it, and for the right reason: the content did reach the account. */
export const kept = (name, isKept, reached, detail) => which === "old"
  ? check(`${name}: the code from before fails this check, as it must`, !isKept && reached, detail)
  : check(name, isKept && !reached, detail);
export const note = (name, v) => console.log(`·    ${name}: ${typeof v === "string" ? v : JSON.stringify(v)}`);
process.on("exit", (code) => {
  const good = !code && planned !== null && ran === planned && passed === planned;
  const line = `${good ? "ok" : "FAIL"} ${basename(process.argv[1])} ${which}: 应有 ${planned} 条，实际执行 ${ran} 条，通过 ${passed} 条`;
  console.log(line); appendFileSync(`${W}/tally.txt`, line + "\n");
  if (!good) process.exitCode = 1;
});
export const done = async (b) => { await b?.close(); process.exit(0); };

/** Outside addresses that the checks click are answered here, so nothing leaves the machine. */
const OUTSIDE = /^https:\/\/(wa\.me|api\.whatsapp\.com|example\.com)\//;
export async function launch(engine = "chromium", o = {}) {
  const b = await pw[engine].launch(o), open = b.newContext.bind(b);
  b.newContext = async (c) => { const ctx = await open(c); await ctx.route(OUTSIDE, (r) => r.fulfill({ contentType: "text/html", body: "<title>outside</title>" })); return ctx; };
  return b;
}
export async function signIn(ctx, email = "test@gmail.com", at = base) {
  const { csrfToken } = await (await ctx.request.get(at + "/api/auth/csrf")).json();
  await ctx.request.post(at + "/api/auth/callback/password", { form: { csrfToken, email, password: "test1234", callbackUrl: at + "/home" }, maxRedirects: 0 });
  const s = await (await ctx.request.get(at + "/api/auth/session")).json();
  if (s?.user?.email !== email) throw new Error("not signed in");
}
/** The document the slides are in: the page itself before, the frame in it now. */
export async function slides(p) {
  await p.waitForLoadState("domcontentloaded");
  for (let i = 0; i < 200; i++) { for (const f of p.frames()) if (await f.evaluate(() => !!window.webdeck && !!document.querySelector("section.slide")).catch(() => false)) return f; await p.waitForTimeout(50); }
  throw new Error("no slides");
}
export async function database() { const sql = new pg.Client(process.env.DATABASE_URL); await sql.connect(); return sql; }
