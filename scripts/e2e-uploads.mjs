#!/usr/bin/env node
// Checks direct uploads end to end against a running site: files go from the browser (or a connector client) straight to
// storage, and only their key passes through Allpage, so a host's request size cap (4.5 MB on Vercel) does not apply.
//   CHROMIUM_PATH=/path/to/chrome E2E_EMAIL=… E2E_PASSWORD=… WEBDECK_TOKEN=<access token> node scripts/e2e-uploads.mjs <base-url> <report-id> [--storage <origin>]
// --storage names the object store's origin when one is configured; files must be PUT there and never to the site.
// The login and the token (for the connector part) are read from the environment and never printed. Never run it against production.
import { chromium } from "playwright-core";

const base = process.argv[2]?.replace(/\/$/, "");
const reportId = process.argv[3];
const si = process.argv.indexOf("--storage");
const storage = si > 0 ? process.argv[si + 1] : null;
const token = process.env.WEBDECK_TOKEN;
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;
if (!base || !reportId || !email || !password) throw new Error("usage: E2E_EMAIL=… E2E_PASSWORD=… e2e-uploads.mjs <base-url> <report-id> [--storage <origin>]");

let step = 0;
const ok = (msg) => console.log(`ok ${++step}  ${msg}`);
function assert(cond, msg) { if (!cond) throw new Error(`FAIL: ${msg}`); }

const MB = 1024 * 1024;
/** A CSV of about `size` bytes, so the reader parses it as a table. */
function csv(size) {
  const rows = ["month,region,revenue,customers"];
  let n = rows[0].length;
  for (let i = 0; n < size; i++) { const r = `2026-${String(i % 12 + 1).padStart(2, "0")},region-${i % 40},${1000 + i},${i % 97}`; rows.push(r); n += r.length + 1; }
  return Buffer.from(rows.join("\n"));
}
const big = { name: "VERIFY-big-sales.csv", mimeType: "text/csv", buffer: csv(6 * MB) };
const small = { name: "VERIFY-说明.txt", mimeType: "text/plain", buffer: Buffer.from("Allpage 直接上传检查。第二季度收入 515 万元。\n") };

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const page = await browser.newPage();
const puts = [];
page.on("request", (r) => { if (r.method() === "PUT") puts.push({ origin: new URL(r.url()).origin, path: new URL(r.url()).pathname, bytes: r.postDataBuffer()?.length ?? null }); });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));

await page.goto(`${base}/login`);
await page.locator('input[name="email"]').fill(email);
await page.getByRole("button", { name: /^(用邮箱继续|Continue with Email)$/ }).click();
await page.locator('input[name="password"]').fill(password);
await page.getByRole("button", { name: /^(登录|Sign in)$/ }).click();
await page.waitForURL((u) => !u.pathname.startsWith("/login"));
ok("logged in");

/** Where the PUTs of this part went: the object store when there is one, else the site's own upload route. */
function checkPuts(what, count) {
  const mine = puts.splice(0);
  assert(mine.length === count, `${what}: ${count} PUT(s), got ${mine.length}`);
  for (const p of mine) {
    if (storage) assert(p.origin === new URL(storage).origin, `${what}: file PUT to the object store, went to ${p.origin}`);
    else assert(p.origin === new URL(base).origin && p.path === "/api/uploads", `${what}: file PUT to /api/uploads, went to ${p.origin}${p.path}`);
  }
  return mine.map((p) => `${p.origin}${storage ? "" : p.path}`).join(", ");
}

// report studio: the panel's file input
await page.goto(`${base}/reports/${reportId}`);
const attached = [];
page.on("response", async (r) => { if (r.request().method() === "POST" && r.url().endsWith(`/api/reports/${reportId}/files`)) attached.push({ status: r.status(), json: await r.json().catch(() => null), sent: r.request().postData() }); });
await page.locator('input[type="file"]').first().setInputFiles([big, small]);
await page.waitForFunction(() => !document.body.textContent.includes("上传中") && !document.body.textContent.includes("uploading"), null, { timeout: 120_000 });
await page.waitForTimeout(500);
assert(attached.length === 2, `two files attached to the report, got ${attached.length}`);
for (const a of attached) {
  assert(a.status === 200 && a.json?.status === "uploaded" && a.json.fileId, `attached and read: ${JSON.stringify(a.json)}`);
  assert(a.sent.length < 1024 && JSON.parse(a.sent).key, `only the key passes through Allpage (${a.sent.length} bytes sent)`);
}
assert(attached.some((a) => a.json.name === big.name) && attached.some((a) => a.json.name === small.name), "both names kept, including the Chinese one");
ok(`report studio: 6 MB CSV and a Chinese-named text file attached; PUT to ${checkPuts("report studio", 2)}`);

// knowledge base: the upload form
await page.goto(`${base}/knowledge`);
await page.locator('input[name="files"]').setInputFiles([small]);
await page.getByRole("button", { name: /上传并抽取|Upload and extract/ }).click();
await page.waitForURL((u) => u.pathname === "/knowledge" && (u.searchParams.has("queued") || u.searchParams.has("error")), { timeout: 120_000 });
const after = new URL(page.url());
assert(after.searchParams.get("queued") === "1", `knowledge upload queued, got ${after.search}`);
assert((await page.content()).includes(small.name), "the file is listed in the knowledge base");
ok(`knowledge base: ${small.name} uploaded and queued; PUT to ${checkPuts("knowledge", 1)}`);

// a file over 50 MB is refused before anything is sent
const refused = await page.evaluate(async () => (await fetch("/api/uploads", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "x.pdf", size: 50 * 1024 * 1024 + 1 }) })).status);
assert(refused === 413, `over 50 MB refused with 413, got ${refused}`);
ok("a file over 50 MB is refused before it is sent: 413");

// a key that is not the organization's is refused
const foreign = await page.evaluate(async (id) => (await fetch(`/api/reports/${id}/files`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: "other-org/00000000-0000-0000-0000-000000000000/x.pdf" }) })).status, reportId);
assert(foreign === 400, `another organization's key refused, got ${foreign}`);
ok("another organization's key is refused: 400");
assert(!errors.length, `no page errors: ${errors.join("; ")}`);
await browser.close();

// connector: small files in one call, big files through storage in three
if (token) {
  const auth = { authorization: `Bearer ${token}` };
  const form = new FormData();
  form.append("file", new File([small.buffer], small.name, { type: small.mimeType }));
  const one = await fetch(`${base}/api/mcp/files`, { method: "POST", headers: auth, body: form });
  const oneJson = await one.json();
  assert(one.ok && oneJson.file_id, `small file in one call: ${JSON.stringify(oneJson)}`);
  ok(`connector, small file in one call: ${oneJson.file_id}`);

  const ticketRes = await fetch(`${base}/api/mcp/files`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ name: big.name, size: big.buffer.length, type: big.mimeType }) });
  const ticket = await ticketRes.json();
  assert(ticketRes.ok && ticket.upload_url && ticket.key, `asked where to send the big file: ${JSON.stringify(ticket).slice(0, 200)}`);
  if (storage) assert(new URL(ticket.upload_url).origin === new URL(storage).origin, "the upload_url is the object store");
  const put = await fetch(ticket.upload_url, { method: "PUT", headers: ticket.headers, body: big.buffer });
  assert(put.ok, `PUT the big file: HTTP ${put.status} ${await put.text()}`);
  const kept = await fetch(`${base}/api/mcp/files`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ key: ticket.key }) });
  const keptJson = await kept.json();
  assert(kept.ok && keptJson.file_id && keptJson.kind, `big file kept: ${JSON.stringify(keptJson)}`);
  ok(`connector, 6 MB file in three calls: ${keptJson.file_id}, read as ${keptJson.kind}`);

  const tampered = await fetch(ticket.upload_url, { method: "PUT", headers: ticket.headers, body: Buffer.concat([big.buffer, Buffer.from("x")]) });
  assert(!tampered.ok, `a file bigger than announced is refused by the store, got HTTP ${tampered.status}`);
  ok(`a file bigger than announced is refused: HTTP ${tampered.status}`);
} else {
  console.log("skip  connector checks: set WEBDECK_TOKEN");
}
console.log("all checks passed");
