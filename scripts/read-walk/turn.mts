// turn.mts    Files that would have to wait too long, on the built site and with the real clock: 90 seconds for one from the store, 60 for one sent to the connector.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { encode } from "next-auth/jwt";
import { chromium } from "playwright-core";
import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db";
import { blobs, knowledgeFiles } from "../../apps/web/lib/db/schema";
import { TOKEN, xlsx } from "./files.mts";
import { reader } from "./screen.mts";

const SITE = "http://localhost:3000", COOKIE = "authjs.session-token", CHECKS = 18;
let ran = 0, red = 0;
const check = (name: string, ok: boolean, more: unknown = "") => { ran++; if (!ok) red++; console.log(ok ? "ok" : "red", name, ok ? "" : JSON.stringify(more)?.slice(0, 700)); };
const BUSY = { zh: "现在读文件的人多，请过几分钟再上传", en: "many files are being read right now. Upload it again in a few minutes" };
const READER = "apps/web/.reader/reader.cjs", FILE = xlsx();
const cookie = `${COOKIE}=${await encode({ token: { sub: "a", sessionVersion: 0 }, secret: process.env.AUTH_SECRET!, salt: COOKIE })}`;
const asPerson = (path: string, body: unknown) => fetch(`${SITE}${path}`, { method: "POST", headers: { cookie, origin: SITE, "content-type": "application/json" }, body: JSON.stringify(body) });
const named = (name: string) => db.select().from(knowledgeFiles).where(eq(knowledgeFiles.name, name));
const stored = async (name: string) => (await db.select({ key: blobs.key }).from(blobs)).filter((b) => b.key.endsWith(name)).length;

// a reading program that says it is ready and never answers: each file takes its whole 40 seconds
renameSync(READER, `${READER}.away`);
writeFileSync(READER, 'const b = Buffer.from(JSON.stringify({ ready: true })), h = Buffer.alloc(5); h.writeUInt32LE(b.length, 0); process.stdout.write(Buffer.concat([h, b])); process.stdin.resume(); setInterval(() => {}, 1000);');
const before = Array.from({ length: 3 }, async (_, i) => {
  const ticket = await (await asPerson("/api/uploads", { name: `slow-${i}.xlsx`, size: FILE.byteLength, type: "", space: "org" })).json();
  await fetch(ticket.url, { method: ticket.method, headers: { ...ticket.headers, cookie }, body: new Uint8Array(FILE) });
  return (await asPerson("/api/slides/read/files", { key: ticket.key })).json();
});
await new Promise((r) => setTimeout(r, 3000));

const browser = await chromium.launch();
const since = Date.now(), after = () => (Date.now() - since) / 1000;
const connector = async () => {
  const form = new FormData(); form.append("file", new File([new Uint8Array(FILE)], "Quillon-sent.xlsx"));
  const r = await fetch(`${SITE}/api/mcp/files`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}` }, body: form });
  return { status: r.status, said: await r.text(), took: after() };
};
const views = [["zh", "desktop"], ["zh", "phone"], ["en", "desktop"], ["en", "phone"]] as const;
const first = connector();
const pages = await Promise.all(views.map(async ([lang, view]) => {
  const phone = view === "phone";
  const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 900 }, isMobile: phone, hasTouch: phone, reducedMotion: "reduce" });
  await ctx.addCookies([[COOKIE, cookie.slice(COOKIE.length + 1)], ["lang", lang], ["tz", "Europe/Berlin"]].map(([name, value]) => ({ name, value, url: SITE })));
  const page = await ctx.newPage(); page.setDefaultTimeout(30_000);
  await page.goto(`${SITE}/slides/${lang}-${view}`);
  if (phone) await page.locator("header button").last().click();
  const name = `Quillon-${lang}-${view}.xlsx`;
  const send = () => page.locator('input[type="file"]').first().setInputFiles({ name, mimeType: "application/octet-stream", buffer: FILE });
  await send();
  return { page, lang, view, name, send, from: after() };
}));
const one = await first;
check("a file sent to the connector is refused after 60 seconds of waiting", one.status === 503 && one.said.includes(BUSY.en) && one.took > 55 && one.took < 70, one);
const waited = await Promise.all(pages.map(async (p) => { await p.page.getByText(BUSY[p.lang]).first().waitFor({ timeout: 110_000 }).catch(() => {}); return after() - p.from; }));
check("a file from the store is refused after 90 seconds of waiting", waited.every((s) => s > 85 && s < 100), waited);
renameSync(`${READER}.away`, READER);
for (const { page, lang, view } of pages) await reader(page, check, lang, view)("that others are being read", BUSY[lang], `busy-${lang}-${view}`);
const left = await Promise.all([...pages.map((p) => p.name), "Quillon-sent.xlsx"].map(async (n) => [(await named(n)).length, await stored(n)]));
check("of the refused files neither a record nor a stored file is left", left.flat().every((n) => n === 0), left);
const slow = await Promise.all(before);
check("the ones before them were given up one by one, each for its own reason", slow.every((r) => r.error?.params?.reason?.code === "file.tooSlow"), slow);
for (const { send, name, page, lang } of pages) {
  await send();
  let row; for (let i = 0; i < 100 && !(row = (await named(name))[0]); i++) await page.waitForTimeout(100);
  check(`${lang}: sent again it is read`, row?.status === "uploaded" && JSON.stringify(row.pages).includes("B2=1234"), row ?? "no row");
}
check("sent again to the connector it is read", (await connector()).status === 200);
await browser.close();
const given = readFileSync(process.env.SERVER_LOG!, "utf8").split("\n").filter((l) => l.includes("file not read"));
check("one line in the log for each, with the reason and without the name", given.filter((l) => l.includes('"code":"queue"')).length === 5 && given.filter((l) => l.includes('"code":"time"')).length === 3 && !given.join().includes("Quillon"), given);
console.log(`${ran - red} of ${CHECKS} ${ran === CHECKS && !red ? "; as it should be" : "; WRONG"}`);
process.exit(ran === CHECKS && !red ? 0 : 1);
