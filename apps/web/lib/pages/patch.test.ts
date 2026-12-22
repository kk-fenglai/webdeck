import { test } from "node:test";
import assert from "node:assert/strict";
import { applyEdits, extractDocument } from "./patch";

test("applies edits in order", () => {
  const r = applyEdits("<h1>Hi</h1><p>a</p>", [{ find: "<h1>Hi</h1>", replace: "<h1 style=\"color:blue\">Hi</h1>" }, { find: "<p>a</p>", replace: "<p>b</p>" }]);
  assert.deepEqual(r, { ok: true, html: "<h1 style=\"color:blue\">Hi</h1><p>b</p>" });
});

test("a find that occurs twice rejects the whole batch", () => {
  assert.deepEqual(applyEdits("<b>x</b><b>x</b>", [{ find: "<b>x</b>", replace: "y" }]), { ok: false, reason: "ambiguous", index: 0 });
});

test("a find made ambiguous by an earlier edit is caught", () => {
  assert.equal(applyEdits("<i>a</i><i>b</i>", [{ find: "<i>b</i>", replace: "<i>a</i>" }, { find: "<i>a</i>", replace: "z" }]).ok, false);
});

test("missing and empty finds fail", () => {
  assert.equal((applyEdits("abc", [{ find: "zzz", replace: "" }]) as { reason: string }).reason, "missing");
  assert.equal((applyEdits("abc", [{ find: "", replace: "x" }]) as { reason: string }).reason, "empty");
});

test("extractDocument unwraps a fenced document and rejects fragments", () => {
  assert.equal(extractDocument("Here:\n```html\n<!DOCTYPE html><html><body>x</body></html>\n```"), "<!DOCTYPE html><html><body>x</body></html>");
  assert.equal(extractDocument("<div>only a fragment</div>"), null);
});

test("extractDocument ends at </html> even after characters that lowercase longer (İ)", () => {
  const doc = `<!DOCTYPE html><html><p>${"İ".repeat(8)}</p></HTML>`;
  assert.equal(extractDocument(`${doc}\n<reply>ok</reply>`), doc);
});
