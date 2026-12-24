import test from "node:test";
import assert from "node:assert/strict";
import { choose, compare, edit, editsOf, forget, notSaved, renew, saved, sending, shown, type FormState } from "./form-edits";

const opened: FormState = { base: { name: "杯", moq: "500" }, mine: {} };

test("only what was changed is sent, and typing it back takes it out again", () => {
  const s = edit(opened, { moq: "900" });
  assert.deepEqual(editsOf(s), { moq: { was: "500", now: "900" } });
  assert.deepEqual(editsOf(edit(s, { moq: "500" })), {});
});

test("when the page is read again, untouched fields show the news and a touched one keeps what it was typed over", () => {
  const s = renew(edit(opened, { moq: "900" }), { name: "保温杯", moq: "800" });
  assert.equal(shown(s, "name"), "保温杯");
  assert.equal(shown(s, "moq"), "900");
  assert.deepEqual(compare(editsOf(s), { name: "保温杯", moq: "800" }), { theirs: { moq: "800" } });
});

test("what is typed while a save runs is not lost, and its next save is no conflict with the first", () => {
  const sent = editsOf(edit(opened, { moq: "900" }));
  const s = saved(edit(edit(opened, { moq: "900" }), { moq: "950", name: "壶" }), sent, { name: "杯", moq: "900" });
  assert.deepEqual(editsOf(s), { moq: { was: "900", now: "950" }, name: { was: "杯", now: "壶" } });
  assert.deepEqual(saved(edit(opened, { moq: "900" }), sent, { name: "杯", moq: "900" }), { base: { name: "杯", moq: "900" }, mine: {} });
});

test("a field changed elsewhere during my save still asks when I had typed in it too", () => {
  const typing = edit(edit(opened, { moq: "900" }), { name: "壶" });
  const s = saved(typing, { moq: { was: "500", now: "900" } }, { name: "保温杯", moq: "900" });
  assert.deepEqual(compare(editsOf(s), { name: "保温杯", moq: "900" }), { theirs: { name: "保温杯" } });
});

test("typing a field back to what it said while its save runs counts, whichever of the answer and the page comes first", () => {
  const s = edit(opened, { moq: "900" });
  const sent = editsOf(s);
  const back = edit(sending(s, sent), { moq: "500" });
  const now = { name: "杯", moq: "900" };
  for (const after of [saved(back, sent, now), saved(renew(back, now), sent, now)]) {
    assert.equal(shown(after, "moq"), "500");
    assert.deepEqual(editsOf(after), { moq: { was: "900", now: "500" } });
  }
  assert.deepEqual(editsOf(notSaved(back)), {});
  assert.equal(shown(saved(forget(back, "moq"), sent, now), "moq"), "900");
});

test("use mine goes over the latest, use theirs drops mine", () => {
  const s = edit(opened, { moq: "900" });
  assert.deepEqual(compare(editsOf(choose(s, "moq", "800", "mine")), { name: "杯", moq: "800" }), { set: { moq: "900" } });
  const theirs = choose(s, "moq", "800", "theirs");
  assert.equal(shown(theirs, "moq"), "800");
  assert.deepEqual(editsOf(theirs), {});
});
