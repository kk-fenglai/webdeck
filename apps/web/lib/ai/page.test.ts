import "../connector/test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { applyEdits, extractDocument } from "../pages/patch";
import { findSlots } from "../pages/slots";
import { draftPage, editPage, pageReply } from "./page";

const turn = { message: "写一页", attachments: [], signal: new AbortController().signal };

test("mock draft streams a whole page with one image to draw and a reply", async () => {
  let out = "";
  for await (const part of draftPage(turn)) if (typeof part === "string") out += part;
  const html = extractDocument(out);
  assert.ok(html);
  assert.deepEqual(findSlots(html).map((s) => s.kind), ["gen"]);
  assert.ok(pageReply(out).length > 0);
});

test("mock edit recolours the heading and applies again to its own result", async () => {
  let out = "";
  for await (const part of draftPage(turn)) if (typeof part === "string") out += part;
  let html = extractDocument(out)!;
  for (let i = 0; i < 2; i++) {
    const answer = await editPage({ ...turn, html });
    assert.equal(answer.mode, "patch");
    const applied = answer.mode === "patch" ? applyEdits(html, answer.edits) : null;
    assert.ok(applied?.ok);
    html = applied.html;
  }
  // theme-lint:off — fixture of the mock edit
  assert.equal((html.match(/<h1 style="color:#2563eb">/g) ?? []).length, 1);
  // theme-lint:on
});

test("pageReply reads the note after the document only", () => {
  assert.equal(pageReply(`<html><p>&lt;reply&gt;</p></html>\n<reply> 好了 </reply>`), "好了");
  assert.equal(pageReply(`<html></html>`), "");
});

test("pageReply finds the note after a page with dotted capital I", () => {
  assert.equal(pageReply(`<html><p>${"İ".repeat(12)}</p></html>\n<reply>好了</reply>`), "好了");
});
