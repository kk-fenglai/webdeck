// Temporary: walk.mts <zh|en>-<desktop|phone>. An app that was let in opens an upload; real curl and a real browser send the files.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { seal } from "../../apps/web/lib/connect/files";
/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { Client } = web("pg"), { chromium } = web("playwright-core"), JSZip = web("jszip"), { translate } = web("./lib/i18n/core.ts");
const [lang, view] = process.argv[2].split("-") as ["zh" | "en", string], c = `${lang}-${view}`, phone = view === "phone";
const t = (s: string, v?: object) => translate(lang, s, v) as string, SITE = "http://localhost:3000";
const db = new Client({ connectionString: process.env.DATABASE_URL }); await db.connect();
let ran = 0, passed = 0;
const check = (what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${c}: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 1200)); };
const browser = await chromium.launch(), problems: string[] = [], outside: string[] = [];
async function fresh() {
  const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 900 }, hasTouch: phone, isMobile: phone, locale: lang === "zh" ? "zh-CN" : "en-US" });
  await ctx.addCookies([["lang", lang], ["tz", "Europe/Berlin"]].map(([name, value]) => ({ name, value, url: SITE })));
  ctx.setDefaultTimeout(20_000);
  const page = await ctx.newPage();
  page.on("request", (r: any) => { const { host, protocol } = new URL(r.url()); if (/^http/.test(protocol) && host !== "localhost:3000" && host !== "other.example") outside.push(r.url()); });
  page.on("pageerror", (e: Error) => problems.push(String(e)));
  page.on("console", (m: any) => { if (m.type() === "error" && !/Failed to load resource|frame-ancestors|X-Frame-Options/.test(m.text())) problems.push(`${m.text()} ${m.location().url}`); });
  return page;
}
const text = (page: any) => page.evaluate(() => document.body.innerText) as Promise<string>;
const shot = async (page: any, name: string) => {
  check(`${name}: nothing runs off the side`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.waitForTimeout(300); const d: Buffer = await page.screenshot({ type: "jpeg", quality: 55, fullPage: true });
  d.toString("base64").match(/.{1,4000}/g)!.forEach((x, i) => console.log(`SHOT ${name}-${c} ${i} ${x}`));
};
const says = async (page: any, what: string, words: string) => { const ok = await page.getByText(words, { exact: false }).first().waitFor().then(() => true, () => false); check(what, ok, ok ? "" : [page.url(), words, (await text(page)).slice(0, 700)]); };
const go = (page: any, to: string) => page.goto(to.startsWith("http") ? to : SITE + to, { waitUntil: "networkidle" });
const signIn = async (page: any, who: string) => { await page.locator('input[name="email"]').fill(`${who}-${c}@example.com`); await page.locator('input[name="password"]').fill("walk-password"); await page.getByRole("button", { name: t("登录"), exact: true }).click(); };
const calls = async (name: string, args: object = {}) => {
  const res = await fetch(`${SITE}/api/mcp`, { method: "POST", headers: { authorization: `Bearer at_walk-${c}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
  const body = await res.json(); if (!body.result) throw new Error(`${name}: ${res.status} ${JSON.stringify(body).slice(0, 300)}`);
  const said = body.result.content[0].text; try { return JSON.parse(said); } catch { return { said, isError: body.result.isError }; }
};
const row = async (id: string) => (await db.query("select name, kind, mime, size, pages, page_count, sheets, status, purpose, org_id, uploaded_by from knowledge_files where id = $1", [id])).rows[0];
const filesPost = (r: any) => r.method() === "POST" && r.url().endsWith("/api/connect/files");
try {
  const dir = mkdtempSync(join(tmpdir(), "walk-"));
  const zip = new JSZip(), rowOf = (...cells: string[]) => `<w:tr>${cells.map((x) => `<w:tc><w:p><w:r><w:t>${x}</w:t></w:r></w:p></w:tc>`).join("")}</w:tr>`;
  zip.file("word/document.xml", `<w:document><w:body><w:p><w:r><w:t>第三季度交期为 30 天，单价 1,180.50 元。</w:t></w:r></w:p><w:tbl>${rowOf("型号", "单价")}${rowOf("K-200", "1180.50")}</w:tbl></w:body></w:document>`);
  const word = join(dir, "季度报告.docx"), table = join(dir, "prices.xlsx");
  writeFileSync(word, await zip.generateAsync({ type: "uint8array" }));
  writeFileSync(table, readFileSync(new URL("../../examples/fixtures/report-source.xlsx", import.meta.url)));
  const bash = (command: string) => { const out = execFileSync("bash", ["-c", command], { cwd: dir, encoding: "utf8" }); return out ? JSON.parse(out) : null; };

  // by command, as the tool gives them
  const one = await calls("add_files"), XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  const w1 = bash(one.commands.up_to_4_mb.replace("/path/to/file", word)); check("curl: the Word file", !!w1.file_id, w1);
  const [ask, put, take] = one.commands.over_4_mb;
  const place = bash(ask.replace("report.pdf", "prices.xlsx").replace("<bytes>", String(readFileSync(table).length)).replace("application/pdf", XLSX));
  bash(put.replace("application/pdf", place.headers["content-type"]).replace("/path/to/report.pdf", table).replace("<upload_url>", place.upload_url));
  const x1 = bash(take.replace("<key>", place.key)); check("curl: the Excel file, in three steps", !!x1.file_id, x1);

  // by the page
  const two = await calls("add_files"), link = two.page_for_the_user, page = await fresh();
  await go(page, link); check("not signed in: to the sign-in page", new URL(page.url()).pathname === "/login", page.url());
  await signIn(page, "lin"); await page.waitForURL("**/connect/files?**"); await page.waitForLoadState("networkidle");
  check("back on this page after signing in", page.url() === link, page.url());
  await says(page, "says what the files are for", t("这些文件原样交给 Allpage，用来写你在 {app} 里同意的那一份网页。表格里看起来是内部的列（如成本、毛利）不会交给写网页的 AI，除非你要求。", { app: "Claude" }));
  await shot(page, "page");
  const picker = page.locator('input[type="file"]'), item = (name: string) => page.locator("li").filter({ hasText: name });
  if (phone) await picker.setInputFiles([word, table]);
  else {
    const data = await page.evaluateHandle((all: { name: string; b: string }[]) => { const d = new DataTransfer(); for (const { name, b } of all) d.items.add(new File([Uint8Array.from(atob(b), (x) => x.charCodeAt(0))], name)); return d; }, [word, table].map((f) => ({ name: f.split("/").pop()!, b: readFileSync(f).toString("base64") })));
    const drop = page.getByRole("button", { name: t("把文件拖到这里，或点击选择") });
    await drop.dispatchEvent("dragover", { dataTransfer: data }); await drop.dispatchEvent("drop", { dataTransfer: data });
  }
  await says(page, "both received", t("收到 {n} 个文件。回到 {app}，告诉它文件传好了。", { n: 2, app: "Claude" })); await shot(page, "received");
  const listed = (await calls("add_files", { upload_id: two.upload_id })).files; check("the app sees both", listed.length === 2, listed);

  // by the website itself, signed in in the same browser
  const site: Record<string, string> = {};
  for (const [f, type] of [[word, ""], [table, XLSX]]) {
    const name = f.split("/").pop()!, data = readFileSync(f), origin = { origin: SITE };
    const p = await (await page.request.post(`${SITE}/api/uploads`, { data: { name, size: data.length, type, space: c }, headers: origin })).json();
    await page.request.fetch(p.url, { method: "PUT", headers: p.headers, data });
    const got = await (await page.request.post(`${SITE}/api/slides/d-${c}/files`, { data: { key: p.key }, headers: origin })).json(); site[name] = got.fileId;
  }
  for (const [name, byCurl] of [["季度报告.docx", w1.file_id], ["prices.xlsx", x1.file_id]]) {
    const same = ({ mime: _, ...r }: any) => JSON.stringify(r), want = await row(site[name]), onPage = await row(listed.find((f: any) => f.name === name).file_id), curl = await row(byCurl);
    check(`${name}: read, by the website`, want?.status === "uploaded" && JSON.stringify(want.pages).length > 40, want);
    check(`${name}: by command the same as by the website`, same(curl) === same(want), [curl, want]);
    check(`${name}: on the page the same as by the website`, same(onPage) === same(want), [onPage, want]);
  }

  // an answer that is lost, one that never came, a file that cannot be read, and too many
  let fate = "";
  await page.route("**/api/connect/files", async (r: any) => {
    if (!r.request().postDataJSON()?.key || !fate) return r.continue();
    const was = fate; fate = ""; if (was === "answer lost") await r.fetch(); return r.abort();
  });
  const note = (name: string, words = name) => ({ name, mimeType: "text/plain", buffer: Buffer.from(words) });
  fate = "answer lost"; await picker.setInputFiles(note("lost.txt"));
  await item("lost.txt").getByText(t("已收到")).waitFor(); check("the answer is lost: the page looks and finds the file", true);
  fate = "never came"; await picker.setInputFiles(note("unsure.txt"));
  await says(page, "no answer: not sure", lang === "zh" ? "没有收到结果，不确定有没有收到这个文件" : "We didn't hear back, so we can't tell whether this file arrived"); await says(page, "and it looked", t("还没有找到这个文件。大文件要多读一会儿，请过一会儿再看。"));
  check("never says that it was not taken", !(await item("unsure.txt").innerText()).includes(t("没有收下：{reason}", { reason: "" }).trim())); await shot(page, "unsure");
  await page.getByRole("button", { name: t("再看一次") }).click(); await page.getByRole("button", { name: t("再看一次") }).waitFor(); check("looking again is possible", true);
  await picker.setInputFiles({ name: "broken.docx", mimeType: "", buffer: Buffer.from("PK\x03\x04 no zip") });
  await item("broken.docx").getByText(t("没有收下：{reason}", { reason: "" }).trim()).waitFor(); check("a file that cannot be read says why", true);
  await picker.setInputFiles(Array.from({ length: 8 }, (_, i) => note(`note-${i}.txt`)));
  await says(page, "the ones over ten are named", t("一次最多 {n} 个文件，这些没有上传：{names}", { n: 10, names: ["note-6.txt", "note-7.txt"].join(lang === "zh" ? "、" : ", ") }));
  await item("note-5.txt").getByText(t("已收到")).waitFor(); await shot(page, "many");
  await go(page, link); check("after a reload: what arrived is still there", (await page.locator("li").count()) === 9 && !(await text(page)).includes("unsure.txt"), await text(page));
  await page.unroute("**/api/connect/files");

  // the page is written from the files
  const made = await calls("generate_page", { user_agreed: true, instruction: "Write a report", file_ids: listed.map((f: any) => f.file_id) });
  const id = made.id ?? made.page_id ?? /[?/]([\w-]{20,})/.exec(JSON.stringify(made))?.[1]; let state: any = made;
  for (let i = 0; i < 40 && !["ready", "failed"].includes(state.status); i++) { await new Promise((r) => setTimeout(r, 1500)); state = await calls("read_page", { id }); }
  check("the page is written from the files", state.status === "ready", [made, state]);
  check("both files are its sources", (await db.query("select file_id from deck_sources where deck_id = $1", [id])).rowCount === 2);

  // who and what is refused
  const boss = await fresh(); await go(boss, link); await signIn(boss, "boss"); await boss.waitForURL("**/connect/files?**");
  await says(boss, "another account is told so", t("这个链接是给另一个账号的")); check("and can add nothing", await boss.locator('input[type="file"]').count() === 0); await shot(boss, "other-account");
  await boss.getByRole("button", { name: t("换账号") }).click(); await boss.waitForURL("**/login*"); check("signing in with another one leads back", SITE + new URL(boss.url()).searchParams.get("next") === link, boss.url());
  await signIn(boss, "lin"); await boss.waitForURL("**/connect/files?**"); check("and there it is", await boss.locator('input[type="file"]').count() === 1);
  const show = new URL(link).searchParams.get("u")!, send = /x-allpage-upload: ([^"]+)"/.exec(two.commands.up_to_4_mb)![1];
  check("the page's address holds no note for commands", !link.includes(send) && show !== send);
  check("what the address holds is refused where commands send", bash(two.commands.up_to_4_mb.replace(send, show).replace("/path/to/file", word)).error?.includes("no longer open"));
  const before = (await db.query("select count(*) from knowledge_files where org_id = $1", [c])).rows[0].count;
  const evil = await page.context().newPage();
  await evil.route("http://other.example/**", (r: any) => r.fulfill({ contentType: "text/html", body: `<iframe src="${link}" width=600 height=600></iframe>` }));
  await evil.goto("http://other.example/", { waitUntil: "load" }); await evil.waitForTimeout(1500);
  check("not shown in a frame of another site", !(await Promise.all(evil.frames().slice(1).map((f: any) => f.evaluate(() => document.body?.innerText ?? "").catch(() => "")))).join("").includes("Allpage"));
  await evil.evaluate(([to, body]: string[]) => fetch(to, { method: "POST", mode: "no-cors", credentials: "include", body }).catch(() => null), [`${SITE}/api/connect/files`, JSON.stringify({ note: show, key: "x" })]); await evil.close();
  check("sent from another site, with their sign-in: refused", (await page.request.post(`${SITE}/api/connect/files`, { data: { note: show }, headers: { origin: "http://other.example" } })).status() === 403);
  check("sent from this one: answered", (await page.request.post(`${SITE}/api/connect/files`, { data: { note: show }, headers: { origin: SITE } })).status() === 200);
  check("nothing came in", (await db.query("select count(*) from knowledge_files where org_id = $1", [c])).rows[0].count === before);

  await go(page, `/connect/files?u=${await seal("page", { id: two.upload_id, connectionId: `app-${c}`, until: Date.now() - 1000 })}`);
  await says(page, "a link that ran out says so", t("这个链接已经过期")); await shot(page, "expired");
  const three = await calls("add_files"); await go(page, three.page_for_the_user);
  await db.query("delete from connections where id = $1", [`app-${c}`]);
  await page.locator('input[type="file"]').setInputFiles(note("late.txt")); await says(page, "disconnected while the page is open: says so", lang === "zh" ? "没有收下：AI 应用的连接已经断开。请重新连接 Allpage" : "Not taken: The AI app is no longer connected. Connect Allpage again"); await shot(page, "ended-meanwhile");
  check("and the command is refused", !!bash(three.commands.up_to_4_mb.replace("/path/to/file", word)).error);
  await go(page, three.page_for_the_user); await says(page, "opened after that: says so", t("这个连接已经断开")); await shot(page, "ended");
  check("no page asked another site for anything", outside.length === 0, outside);
  check("the browser had nothing to complain about", problems.length === 0, problems);
} catch (e) { check("the walk broke off", false, String(e)); }
console.log(`${c}: ${passed} of ${ran}`); await browser.close(); await db.end(); process.exit(passed === ran && ran > 40 ? 0 : 1);
