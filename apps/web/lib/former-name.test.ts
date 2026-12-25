// The product was called WebDeck. What was stored or published then keeps working and reads as Allpage, with
// nothing changed in the database.
import "./connector/test-env";
import { migrated } from "./db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { authorOf } from "./author";
import { db } from "./db";
import { orgs } from "./db/schema";
import { msg, storedMessage } from "./i18n/errors";
import { publicHtml } from "./public-html";

before(async () => { await migrated(); });

test("a space stored under the former default name is shown under the present one, and stays nameless to the AI", async () => {
  await db.insert(orgs).values([
    { id: "zh", slug: "zh", name: "WebDeck 用户", settings: { personalOf: "a" } },
    { id: "en", slug: "en", name: "WebDeck user", settings: { personalOf: "b" } },
    { id: "own", slug: "own", name: "WebDeck Fans GmbH" },
  ]);
  const rows = await db.select().from(orgs).orderBy(orgs.id);
  assert.deepEqual(rows.map((o) => o.name), ["Allpage user", "WebDeck Fans GmbH", "Allpage 用户"]);
  assert.deepEqual(rows.map((o) => authorOf(o).kind), ["unnamed-person", "company", "unnamed-person"]);
  const stored = await db.execute(sql`select name from orgs where id = 'zh'`);
  assert.equal((stored.rows[0] as { name: string }).name, "WebDeck 用户");
  for (const name of ["WebDeck 用户", "WebDeck user"]) assert.deepEqual(authorOf({ name, brand: {}, settings: { personalOf: "a" } }), { kind: "unnamed-person" });
});

test("the preview of a link published then does not give readers the name that stands for none, and the page's own words stay", () => {
  const page = (from: string) => `<html lang="zh-CN"><head><title>WebDeck 用户</title>
<meta name="description" content="${from} · 给 WebDeck user 的幻灯片">
<meta property="og:description" content="${from} · 给 WebDeck user 的幻灯片">
<meta property="og:site_name" content="${from}">
</head><body><main class="wd-deck"><p>WebDeck 用户</p>
</main>
<script></script></body></html>`;
  for (const none of ["WebDeck 用户", "WebDeck user"]) assert.equal(publicHtml(page(none), null), page("Allpage"));
  assert.equal(publicHtml(page("Kaiyue GmbH"), null), page("Kaiyue GmbH"));
});

test("a reason stored as a sentence with the former name is still known", () => {
  assert.deepEqual(storedMessage("WebDeck 内部出错，没有写成这个页面。请再试一次；如果一直这样，请联系网站管理员"), msg("turn.internal"));
  assert.deepEqual(storedMessage("读取失败：这个网站不让 WebDeck 读取，请把内容存成文件再上传"), msg("read.failed", { reason: msg("url.refused") }));
});
