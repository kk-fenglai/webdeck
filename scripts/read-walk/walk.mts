// walk.mts chromium | firefox | webkit
import { execFileSync } from "node:child_process";
import { readFileSync, renameSync } from "node:fs";
import { encode } from "next-auth/jwt";
import * as playwright from "playwright-core";
import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db";
import { deckSources, knowledgeFiles } from "../../apps/web/lib/db/schema";
import { extractCardsForFile, takeFile } from "../../apps/web/lib/ai/extract";
import { big, docx, TOKEN, WORDS, xlsx } from "./files.mts";

const SITE = "http://localhost:3000", COOKIE = "authjs.session-token", CHECKS = 36;
const engine = process.argv[2] as "chromium" | "firefox" | "webkit";
let ran = 0, red = 0;
const check = (name: string, ok: boolean, more: unknown = "") => { ran++; if (!ok) red++; console.log(ok ? "ok" : "red", name, ok ? "" : JSON.stringify(more)?.slice(0, 700)); };
const right = (f: typeof knowledgeFiles.$inferSelect | undefined, kind: string) => !!f && f.status !== "failed" && f.kind === kind && JSON.stringify(f.pages).includes(kind === "xlsx" ? "B2=1234" : WORDS);
const named = async (name: string) => (await db.select().from(knowledgeFiles).where(eq(knowledgeFiles.name, name)))[0];
const FILES = { xlsx: xlsx(), docx: await docx() };

// 1. the connector: a file sent to it
for (const [kind, body] of Object.entries(FILES)) {
  const form = new FormData(); form.append("file", new File([new Uint8Array(body)], `sent.${kind}`));
  const r = await fetch(`${SITE}/api/mcp/files`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}` }, body: form });
  const said = await r.json();
  check(`connector upload, ${kind}`, r.status === 200 && right(await named(`sent.${kind}`), kind), said);
}
// 2. the connector: an address with a file behind it
const call = async (name: string, args: unknown) => {
  const r = await fetch(`${SITE}/api/mcp`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
  const text = await r.text();
  return JSON.parse(JSON.parse(text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data:"))!.slice(5)).result.content[0].text);
};
const made = await call("generate_page", { instruction: "一页汇报", urls: ["xlsx", "docx"].map((k) => `https://raw.githubusercontent.com/${process.env.GITHUB_REPOSITORY}/${process.env.GITHUB_SHA}/scripts/read-walk/a.${k}`) });
let state = { status: "" } as { status: string };
for (let i = 0; i < 60 && !["ready", "failed"].includes(state.status); i++) { await new Promise((r) => setTimeout(r, 2000)); state = await call("read_page", { id: made.id }); }
const linked = (await db.select({ f: knowledgeFiles }).from(deckSources).innerJoin(knowledgeFiles, eq(knowledgeFiles.id, deckSources.fileId)).where(eq(deckSources.deckId, made.id))).map((r) => r.f);
for (const kind of ["xlsx", "docx"]) check(`an address given to generate_page, ${kind}`, right(linked.find((f) => f.name === `a.${kind}`), kind), { state, linked: linked.map((f) => [f.name, f.status, f.error]) });

// 3. and 4. in the browser: the project window and the knowledge base, then what a person reads about a file that is too much
const token = await encode({ token: { sub: "a", sessionVersion: 0 }, secret: process.env.AUTH_SECRET!, salt: COOKIE });
const browser = await playwright[engine].launch();
const TOO_MUCH = { zh: "文件内容太多，读不了。请删掉不用的工作表或图片，或分成几份再上传", en: "the file holds too much to read. Remove sheets or pictures you don't need, or split it into several files" };
const NOT_STARTED = { zh: "网站这边出了问题，这份文件没有读成。文件没有坏，请过几分钟再上传；还是不行，请联系网站管理员", en: "something went wrong on our side and this file was not read. The file itself is not the problem. Upload it again in a few minutes, and contact the site's administrator if it still fails" };
/** The built site while the reading program is not where it should be. */
const READER = "apps/web/.reader/reader.cjs";
async function withoutReader<T>(run: () => Promise<T>) { renameSync(READER, `${READER}.away`); try { return await run(); } finally { renameSync(`${READER}.away`, READER); } }
const many = await docx(20_001);
const cookie = `${COOKIE}=${token}`;
const asPerson = (path: string, body: unknown) => fetch(`${SITE}${path}`, { method: "POST", headers: { cookie, origin: SITE, "content-type": "application/json" }, body: JSON.stringify(body) });
/** The reading processes there are at this moment. */
const readers = () => { try { return execFileSync("pgrep", ["-f", "reader\\.cjs"], { encoding: "utf8" }).trim().split("\n"); } catch { return []; } };
const isReading = () => readers().length > 0;
/** While a big file is read for someone: what the knowledge base can still do, and that a file added there waits for its turn. */
async function besideAnother() {
  const done: string[] = [], seen = new Set<string>();
  let most = 0;
  const form = new FormData(); form.append("file", new File([new Uint8Array(big())], "big.xlsx"));
  const first = fetch(`${SITE}/api/mcp/files`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}` }, body: form }).then(async (r) => { const said = await r.text(); done.push("big"); return { status: r.status, said }; });
  const ticket = await (await asPerson("/api/uploads", { name: "next.xlsx", size: FILES.xlsx.byteLength, type: "", space: "org" })).json();
  await fetch(ticket.url, { method: ticket.method, headers: { ...ticket.headers, cookie }, body: new Uint8Array(FILES.xlsx) });
  while (!isReading() && !done.length) await new Promise((r) => setTimeout(r, 20));
  const second = asPerson("/api/knowledge?space=org", { key: ticket.key }).then(async (r) => { const said = await r.json(); done.push("next"); return { status: r.status, said }; });
  const list = await fetch(`${SITE}/api/knowledge?space=org`, { headers: { cookie } });
  check("while a file is read the knowledge base says how its files are doing", list.status === 200 && isReading() && !done.length, { status: list.status, done });
  const run = await takeFile("org", (await named("base.xlsx")).id, "again");
  if (run) await extractCardsForFile(run);
  check("while a file is read another one can be extracted again", !!run && (await named("base.xlsx")).status === "ready" && isReading() && !done.length, { run: !!run, done });
  // the order of the answers does not tell: after the big file is read it is still being saved
  while (done.length < 2) { const now = readers(); most = Math.max(most, now.length); now.forEach((pid) => seen.add(pid)); await new Promise((r) => setTimeout(r, 5)); }
  const [one, two] = await Promise.all([first, second]);
  check("the big file is read", one.status === 200 && JSON.stringify((await named("big.xlsx"))?.pages).includes("A2=1000"), { status: one.status, said: one.said.slice(0, 300) });
  check("a file added to the knowledge base meanwhile waits for its turn and is read", most === 1 && seen.size === 2 && two.status === 200 && right(await named("next.xlsx"), "xlsx"), { done, most, processes: seen.size, ...two });
}
{
  const form = new FormData(); form.append("file", new File([new Uint8Array(FILES.xlsx)], "Quillon-gone.xlsx"));
  const r = await withoutReader(() => fetch(`${SITE}/api/mcp/files`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}` }, body: form }));
  const said = await r.text();
  check("without the reading program the connector says that the site did not read it", r.status === 422 && said.includes(NOT_STARTED.en), said);
}
for (const [lang, view] of [["zh", "desktop"], ["zh", "phone"], ["en", "desktop"], ["en", "phone"]] as const) {
  const phone = view === "phone";
  const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 900 }, isMobile: phone && engine !== "firefox", hasTouch: phone, reducedMotion: "reduce" });
  await ctx.addCookies([[COOKIE, token], ["lang", lang], ["tz", "Europe/Berlin"]].map(([name, value]) => ({ name, value, url: SITE })));
  const page = await ctx.newPage(); page.setDefaultTimeout(30_000);
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  if (lang === "zh" && !phone) {
    await page.goto(`${SITE}/slides/read`);
    const answers = Object.keys(FILES).map((kind) => page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/api/slides/read/files") && r.request().postData()!.includes(`studio.${kind}`)));
    await page.locator('input[type="file"]').first().setInputFiles(Object.entries(FILES).map(([kind, buffer]) => ({ name: `studio.${kind}`, mimeType: "application/octet-stream", buffer })));
    await Promise.all(answers);
    for (const kind of Object.keys(FILES)) check(`project window, ${kind}`, right(await named(`studio.${kind}`), kind));
    await page.goto(`${SITE}/knowledge`);
    await page.locator('input[name="files"]').setInputFiles(Object.entries(FILES).map(([kind, buffer]) => ({ name: `base.${kind}`, mimeType: "application/octet-stream", buffer })));
    await page.getByRole("button", { name: "上传并抽取" }).click();
    // the table has a product in it, the letter has none
    for (const [kind, stage] of [["xlsx", "已完成"], ["docx", "没有整理出卡片"]]) {
      const shown = await page.locator("li", { hasText: `base.${kind}` }).getByText(stage, { exact: true }).waitFor({ timeout: 60_000 }).then(() => true, () => false);
      check(`knowledge base, ${kind}`, shown && right(await named(`base.${kind}`), kind), await page.locator("body").innerText());
    }
    await besideAnother();
  }
  await page.goto(`${SITE}/slides/${lang}-${view}`);
  if (phone) await page.locator("header button").last().click(); // the chat is a closed drawer here
  await page.locator('input[type="file"]').first().setInputFiles({ name: "Quillon-特别.docx", mimeType: "application/octet-stream", buffer: many });
  /** The whole sentence can be seen: nothing cut off, inside the window, nothing to scroll sideways. */
  const read = async (what: string, words: string, shot: string) => {
    const said = page.getByText(words, { exact: false }).first();
    await said.waitFor().catch(() => {});
    check(`${lang} ${view}: the person reads ${what}`, await said.isVisible(), await page.locator("body").innerText());
    const seen = await said.evaluate((e, words) => {
      e.scrollIntoView({ block: "center" });
      const node = [...e.childNodes].find((n) => n.textContent!.includes(words)) ?? e, range = document.createRange();
      range.selectNodeContents(node);
      const lines = [...range.getClientRects()].filter((r) => r.width > 0);
      return { ok: lines.length > 0 && document.documentElement.scrollWidth <= innerWidth && lines.every((l) => l.left >= 0 && l.right <= innerWidth && l.top >= 0 && l.bottom <= innerHeight && [l.left + 2, l.right - 2].every((x) => e.contains(document.elementFromPoint(x, (l.top + l.bottom) / 2)))), lines: lines.map((l) => [l.left, l.top, l.right, l.bottom].map(Math.round)) };
    }, words).catch((e) => ({ ok: false, lines: String(e).slice(0, 300) }));
    check(`${lang} ${view}: all of it is on the screen: ${what}`, seen.ok, seen);
    const jpg = await page.screenshot({ type: "jpeg", quality: 75 });
    console.log(jpg.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${shot} ${i} ${d}`).join("\n"));
  };
  await read("why", TOO_MUCH[lang], `${engine}-${lang}-${view}`);
  await withoutReader(async () => {
    await page.locator('input[type="file"]').first().setInputFiles({ name: "Quillon-gone-特别.xlsx", mimeType: "application/octet-stream", buffer: FILES.xlsx });
    await read("that the site did not read it", NOT_STARTED[lang], `gone-${engine}-${lang}-${view}`);
  });
  check(`${lang} ${view}: no error on the page`, !errors.length, errors);
}
await browser.close();
const log = readFileSync(process.env.SERVER_LOG!, "utf8"), given = log.split("\n").filter((l) => l.includes("file not read"));
check("one line in the log for each file given up, with format, size and reason", given.filter((l) => /"format":"docx","bytes":\d+/.test(l) && l.includes('"code":"parts"')).length === 4 && given.length === 9, given);
check("and one for each that was not read because the program did not start", given.filter((l) => /"format":"xlsx","bytes":\d+/.test(l) && l.includes('"code":"unstarted"')).length === 5, given);
check("no name of a file in the log", !/Quillon|特别/.test(log));
console.log(`${ran - red} of ${CHECKS} ${ran === CHECKS && !red ? "; as it should be" : "; WRONG"}`);
process.exit(ran === CHECKS && !red ? 0 : 1);
