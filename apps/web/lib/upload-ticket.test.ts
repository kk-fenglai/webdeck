import test from "node:test";
import assert from "node:assert/strict";
import { msg } from "./i18n/errors";
import { nameOfKey, newKey, ownsKey, refuseUpload, signPut, verifyPut } from "./upload-ticket";

test("a key belongs to the organization that made it and keeps the file name", () => {
  const key = newKey("org-1", "报告 Q3/final.pdf");
  assert.ok(ownsKey("org-1", key));
  assert.equal(nameOfKey(key), "报告 Q3/final.pdf");
  assert.equal(ownsKey("org-2", key), false, "another organization's key");
  assert.equal(ownsKey("org-1", "org-1/../org-2/x.pdf"), false, "a made-up path");
  assert.equal(ownsKey("org-1", "org-1x/" + key.split("/").slice(1).join("/")), false, "an org id that only starts the same");
});

test("an upload is refused when it is empty, unnamed or over 50 MB", () => {
  assert.equal(refuseUpload({ name: "a.pdf", size: 10 }), null);
  assert.equal(refuseUpload({ name: "a.pdf", size: 50 * 1024 * 1024 }), null, "exactly 50 MB");
  assert.deepEqual(refuseUpload({ name: "a.pdf", size: 50 * 1024 * 1024 + 1 }), msg("upload.tooBig", { n: 50 }));
  assert.deepEqual(refuseUpload({ name: "a.pdf", size: 0 }), msg("upload.empty"));
  assert.deepEqual(refuseUpload({ size: 10 }), msg("upload.name"));
});

test("a signed PUT is accepted until it expires and only with the secret that signed it", async () => {
  const claim = { key: "org-1/x/a.pdf", type: "application/pdf", size: 10, exp: 2_000 };
  const token = await signPut(claim, "s1");
  assert.deepEqual(await verifyPut(token, "s1", 1_000), claim);
  assert.equal(await verifyPut(token, "s1", 2_000), null, "expired");
  assert.equal(await verifyPut(token, "s2", 1_000), null, "another secret");
  const [body, sig] = token.split(".");
  const forged = Buffer.from(JSON.stringify({ ...claim, size: 99 })).toString("base64url");
  assert.equal(await verifyPut(`${forged}.${sig}`, "s1", 1_000), null, "a changed claim");
  assert.ok(body);
});
