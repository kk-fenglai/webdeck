// What the browser says when something was sent and no answer came: never that it was not saved. The register below fails
// for a new place that hears of a failure and does not go through lib/no-answer.ts. It sees `catch`, `.catch()` and the second
// function of `.then()` in the code that runs in the browser, and every request there that is not a plain read. It does not see
// a failure nobody listens for, whether a reason given below is right, or a plain form, where Next shows its own error page.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { msg, UNSURE } from "./i18n/errors";
import { noAnswer, whyRefused } from "./no-answer";

const READS = "only reads", KEEPS = "this browser's own storage or clipboard", TURN = "an AI turn: says the connection was lost, or waits for the turn like after a reload";
/** By file, what each failure is that is heard of without noAnswer. */
const OTHER: Record<string, string[]> = {
  "app/(admin)/knowledge/follow-progress.tsx": [READS],
  "app/(admin)/knowledge/upload-form.tsx": ["the file did not reach the store, and nothing was asked of Allpage yet", "says upload.unanswered", "an answer without words: says upload.unanswered"],
  "components/client.tsx": [KEEPS, KEEPS],
  "components/home/composer.tsx": [KEEPS, KEEPS, "an answer without words", "attachFile gives the reason", KEEPS],
  "components/page-studio.tsx": [TURN, "an answer without words"],
  "components/share-dialog.tsx": [READS, READS],
  "components/shell/app-sidebar.tsx": [KEEPS, KEEPS],
  "components/shell/app-topbar.tsx": ["the language is chosen on this device already"],
  "components/shell/new-project.tsx": [READS],
  "components/slides-info.tsx": [READS],
  "components/slides-menus.tsx": [READS],
  "components/slides-studio.tsx": ["builds the preview", TURN, "an answer without words", READS, "the theme goes back, without a word", "stays not submitted, without a word"],
  "components/studio/internal-columns.tsx": ["an answer without words: whyRefused"],
  "components/studio/sources.tsx": ["an answer without words: whyRefused", "an answer without words", "attachFile gives the reason"],
  "components/studio/use-first-turn.ts": [KEEPS, KEEPS],
  "components/studio/use-lock.ts": [READS],
  "lib/upload-client.ts": ["an answer without words"],
};
/** Requests that change something: who says what became of them. */
const CHANGES: Record<string, string[]> = {
  "components/page-studio.tsx": [TURN],
  "components/slides-studio.tsx": [TURN],
  "components/studio/internal-columns.tsx": ["noAnswer and whyRefused"],
  "components/studio/sources.tsx": ["noAnswer and whyRefused"],
  "lib/upload-client.ts": ["the ticket for the store: nothing is attached yet", "the store itself: nothing is attached yet", "attachFile: noAnswer; the upload form says upload.unanswered"],
};

const web = fileURLToPath(new URL("../", import.meta.url));
const inBrowser = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "app", "components", "lib"], { cwd: web, encoding: "utf8" }).split("\n")
  .filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".test.ts")).map((file) => ({ file, code: readFileSync(web + file, "utf8") }))
  .filter(({ file, code }) => /^\s*"use client"/.test(code) || file === "components/studio/delete-project.ts" || file === "lib/upload-client.ts");

/** The failures a file hears of without noAnswer, and the requests in it that are not plain reads. */
function look(file: string, code: string) {
  const heard: string[] = [], sent: string[] = [];
  const failure = (n: ts.Node) => { if (!/\bnoAnswer\(/.test(n.getText())) heard.push(n.getText().slice(0, 80)); };
  const visit = (n: ts.Node) => {
    if (ts.isCatchClause(n)) failure(n);
    if (ts.isCallExpression(n)) {
      const name = ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : n.expression.getText();
      if (name === "catch") failure(n.arguments[0]);
      if (name === "then" && n.arguments[1]) failure(n.arguments[1]);
      if (name === "fetch" && /\bmethod\b/.test(n.arguments[1]?.getText() ?? "")) sent.push(n.getText().slice(0, 80));
    }
    ts.forEachChild(n, visit);
  };
  visit(ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
  return { heard, sent };
}

test("whoever hears that something sent has failed says that nobody knows, or is named above with the reason", () => {
  for (const { file, code } of inBrowser) {
    const { heard, sent } = look(file, code);
    assert.equal(heard.length, OTHER[file]?.length ?? 0, `${file}: use noAnswer of lib/no-answer.ts, or name it in OTHER:\n${heard.join("\n")}`);
    assert.equal(sent.length, CHANGES[file]?.length ?? 0, `${file}: name the request in CHANGES:\n${sent.join("\n")}`);
  }
  for (const file of Object.keys({ ...OTHER, ...CHANGES })) assert.ok(inBrowser.some((f) => f.file === file), `${file} is gone`);
});

test("the register sees each way to hear of a failure, and a request that changes something", () => {
  const bad = "try { await save(); } catch { say(\"not saved\"); } save().catch(() => null); save().then(ok, () => say(\"not saved\")); fetch(\"/x\", { method: \"DELETE\" });";
  const good = "try { await save(); } catch (e) { say(noAnswer(e, \"step.unknown\")); } save().catch((e) => say(noAnswer(e, \"step.unknown\"))); save().then(ok); fetch(\"/x\");";
  assert.deepEqual([look("a.ts", bad), look("a.ts", good)].map((x) => [x.heard.length, x.sent.length]), [[3, 1], [0, 0]]);
});

test("a failure is never said to have saved nothing, except on a page older than the server; a redirect goes on", () => {
  for (const unsure of UNSURE) for (const e of [new TypeError("Failed to fetch"), Object.assign(new Error("x"), { digest: "123" }), null]) assert.deepEqual(noAnswer(e, unsure), msg(unsure));
  assert.deepEqual(noAnswer(new UnrecognizedActionError("x"), "step.unknown"), msg("form.outdated"));
  const redirect = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;push;/home;307;" });
  assert.throws(() => noAnswer(redirect, "step.unknown"), (e) => e === redirect);
});

test("a route that says why is believed; one that breaks says nothing about what it did", () => {
  const why = (status: number, error: unknown) => whyRefused(status, error, msg("source.remove"), "step.unknown").code;
  assert.equal(why(409, msg("source.busy")), "source.busy");
  assert.equal(why(500, msg("source.remove")), "source.remove");
  for (const status of [400, 403, 404]) assert.equal(why(status, "forbidden"), "source.remove");
  for (const error of [undefined, "Internal Server Error", { code: "504", message: "FUNCTION_INVOCATION_TIMEOUT" }]) assert.equal(why(504, error), "step.unknown");
});
