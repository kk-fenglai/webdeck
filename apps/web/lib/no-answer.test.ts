// What the browser and server say when something was sent and no answer came: never that it was not saved. The registers below
// fail for a new place that hears of a failure without going through lib/no-answer.ts (browser) or handling CommitUnknown / an
// unsure message (server actions and API routes). Checks walk the TypeScript AST so comments or strings cannot bypass them.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { msg, UNSURE } from "./i18n/errors";
import { noAnswer, whyRefused } from "./no-answer";

const READS = "only reads", KEEPS = "this browser's own storage or clipboard", ASKS = "works something out here: nothing is sent", TURN = "an AI turn: says the connection was lost, or waits for the turn like after a reload";
const REQ_BODY = "reads the request body: nothing was written yet";
/** By file, what each failure is that is heard of in browser code without noAnswer. */
const OTHER: Record<string, string[]> = {
  "app/(admin)/knowledge/follow-progress.tsx": [READS],
  "app/(admin)/knowledge/upload-form.tsx": ["the file did not reach the store, and nothing was asked of Allpage yet", "says upload.unanswered", "an answer without words: says upload.unanswered"],
  "components/client.tsx": [KEEPS, KEEPS],
  "components/deck-editing.ts": [ASKS],
  "components/home/composer.tsx": [KEEPS, KEEPS, "an answer without words", "attachFile gives the reason", KEEPS],
  "components/page-studio.tsx": [TURN, "an answer without words"],
  "components/file-drop.tsx": ["reads whether the file arrived", "sendFile: before the server takes the file", "checks the server and shows upload.unsure"],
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
  "components/studio/use-turn-stop.ts": [
    KEEPS, KEEPS, KEEPS,
    "stop request abort cleanup",
    "DELETE /lock body parse",
    "GET /lock body parse",
    "DELETE /lock failed: never guesses stopped, rechecks lock",
    "GET /lock body parse",
    "GET /lock failed: marks stopFailed for retry",
    "GET /lock body parse",
    "GET /lock failed: marks stopFailed for retry",
  ],
  "lib/first-turn.ts": [KEEPS],
  "lib/home-draft.ts": [KEEPS],
  "lib/i18n/core.ts": [ASKS],
  "lib/i18n/errors.ts": [ASKS],
  "lib/i18n/time-zone.ts": [ASKS],
  "lib/next-path.ts": [ASKS, ASKS],
  "lib/pages/blocked.ts": [ASKS],
  "lib/slides/pdf-client.ts": ["an answer without words", "only reads: the PDF"],
  "lib/slides/studio.ts": [ASKS, ASKS],
  "lib/unsent.ts": [KEEPS, KEEPS, KEEPS],
  "lib/upload-client.ts": ["an answer without words"],
};
/** Requests in browser code that change something: who says what became of them. */
const CHANGES: Record<string, string[]> = {
  "components/file-drop.tsx": ["checks the server and shows upload.unsure on no answer"],
  "components/page-studio.tsx": [TURN],
  "components/slides-studio.tsx": [TURN],
  "components/studio/internal-columns.tsx": ["noAnswer and whyRefused"],
  "components/studio/sources.tsx": ["noAnswer and whyRefused"],
  "lib/upload-client.ts": ["the ticket for the store: nothing is attached yet", "the store itself: nothing is attached yet", "attachFile: noAnswer; the upload form says upload.unanswered"],
};
/** By file, what each failure is that is heard of in server actions or API routes without CommitUnknown / notSaved / UNSURE. */
const SERVER_OTHER: Record<string, string[]> = {
  "app/(admin)/knowledge/actions.ts": ["fetchUrlPages only: nothing was written to the database yet"],
  "app/(admin)/pages/actions.ts": [
    "attempt: UserError (including CommitUnknown) keeps its own message, unexpected errors rethrow",
    "publishTarget: checks forbidden on read, rethrows others",
    "importPage: UserError (including CommitUnknown) keeps its own message, unexpected errors rethrow",
  ],
  "app/(admin)/settings/balance/actions.ts": ["setMonthlyAlert: redirects to ?alert=unknown when !writeRefused(e)"],
  "app/(admin)/settings/token-actions.ts": ["returns the UserError.said already produced by notSaved()"],
  "app/(admin)/slides/actions.ts": [
    "attempt: UserError (including CommitUnknown) keeps its own message, unexpected errors rethrow",
    "formTarget: checks forbidden on read, rethrows others",
  ],
  "app/(auth)/login/actions.ts": [
    "sendLink: checks unsure flag on AuthError for mail send",
    "notSignedIn: sign-in check, distinguishes AuthError from wrong password",
  ],
  "app/api/account/confirm-email/route.ts": [REQ_BODY, "rethrows everything except unique-email conflict"],
  "app/api/account/first-link/route.ts": [REQ_BODY],
  "app/api/connect/files/route.ts": [REQ_BODY, "takeUpload before DB write"],
  "app/api/decks/[id]/pdf/route.ts": ["exports PDF: read-only"],
  "app/api/decks/[id]/preview/route.ts": ["checks view permission: read-only"],
  "app/api/files/[id]/route.ts": ["reads a stored file: read-only"],
  "app/api/knowledge/route.ts": [REQ_BODY, "takeUpload before DB write", "readUpload before DB write"],
  "app/api/mcp/files/route.ts": [REQ_BODY, REQ_BODY],
  "app/api/mcp/route.ts": [REQ_BODY],
  "app/api/pages/[id]/chat/route.ts": ["permission check before turn", REQ_BODY, "AI turn stream error", "best-effort lock release"],
  "app/api/pages/[id]/lock/route.ts": ["checks view permission: read-only", "checks edit permission before stop", REQ_BODY],
  "app/api/pages/img/[token]/route.ts": ["reads a stored image: read-only"],
  "app/api/slides/[id]/chat/route.ts": ["permission check before turn", REQ_BODY, "best-effort lock release", "AI turn stream error"],
  "app/api/slides/[id]/files/route.ts": [
    "permission check before upload",
    REQ_BODY,
    "takeUpload before DB write",
    "readUpload before DB write",
    REQ_BODY,
    REQ_BODY,
    "returns the UserError.said already produced by notSaved()",
  ],
  "app/api/stripe/webhook/route.ts": ["returns 500 so Stripe retries idempotently"],
  "app/api/uploads/route.ts": [REQ_BODY],
  "app/connect/actions.ts": ["pointsNowhere FK check only; rethrows all other errors"],
};

const web = fileURLToPath(new URL("../", import.meta.url));
const ours = new Map(execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "app", "components", "lib"], { cwd: web, encoding: "utf8" }).split("\n")
  .filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".test.ts")).map((f) => [f, readFileSync(web + f, "utf8")]));
/** The files that say "use client", and all they import, up to the actions, which run on the server. */
const reached = new Set([...ours.keys()].filter((f) => /^\s*"use client"/.test(ours.get(f)!)));
for (const file of reached) for (const [, from, later] of ours.get(file)!.matchAll(/^(?:import|export)(?! type)[^;]*?from "([^"]+)"|import\("([^"]+)"\)/gm)) {
  const to = from ?? later, path = to.startsWith("@/") ? to.slice(2) : posix.join(posix.dirname(file), to);
  const found = !/^(@\/|\.)/.test(to) ? undefined : ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].map((end) => path + end).find((f) => ours.has(f));
  if (found && !/^\s*"use server"/.test(ours.get(found)!)) reached.add(found);
}
const inBrowser = [...reached].map((file) => ({ file, code: ours.get(file)! }));
const onServer = [...ours.entries()]
  .filter(([f, code]) => (/^\s*"use server"/.test(code) || /^app\/api\/.*\/route\.ts$/.test(f)))
  .map(([file, code]) => ({ file, code }));

const UNSURE_SET = new Set<string>(UNSURE);

function calleeName(expr: ts.Expression): string | undefined {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text;
  return undefined;
}

/** True when `node` contains an AST call to one of `names` (comments and strings are ignored). */
function callsAny(node: ts.Node, names: Set<string>): boolean {
  let found = false;
  const walk = (n: ts.Node) => {
    if (found) return;
    if (ts.isCallExpression(n)) {
      const name = calleeName(n.expression);
      if (name && names.has(name)) { found = true; return; }
    }
    ts.forEachChild(n, walk);
  };
  walk(node);
  return found;
}

/** True when `node` handles CommitUnknown, calls notSaved/noAnswer, or constructs an UNSURE message via AST. */
function handlesUnsureOnServer(node: ts.Node, helpers: Set<string>): boolean {
  let found = false;
  const walk = (n: ts.Node) => {
    if (found) return;
    if (ts.isCallExpression(n)) {
      const name = calleeName(n.expression);
      if (name && (name === "notSaved" || name === "noAnswer" || helpers.has(name))) { found = true; return; }
      if (name === "msg" && n.arguments[0] && ts.isStringLiteral(n.arguments[0]) && UNSURE_SET.has(n.arguments[0].text)) { found = true; return; }
    }
    if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "CommitUnknown") { found = true; return; }
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword && ts.isIdentifier(n.right) && n.right.text === "CommitUnknown") { found = true; return; }
    ts.forEachChild(n, walk);
  };
  walk(node);
  return found;
}

/** Names of local functions/arrow-functions in `sf` whose bodies satisfy `predicate`. */
function localHelpers(sf: ts.SourceFile, predicate: (body: ts.Node, helpers: Set<string>) => boolean): Set<string> {
  const helpers = new Set<string>();
  const defs: [string, ts.Node][] = [];
  const collect = (n: ts.Node) => {
    if (ts.isFunctionDeclaration(n) && n.name && n.body) defs.push([n.name.text, n.body]);
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) defs.push([n.name.text, n.initializer.body]);
    ts.forEachChild(n, collect);
  };
  collect(sf);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [name, body] of defs) if (!helpers.has(name) && predicate(body, helpers)) { helpers.add(name); changed = true; }
  }
  return helpers;
}

function hasMethodOption(arg: ts.Expression | undefined): boolean {
  if (!arg || !ts.isObjectLiteralExpression(arg)) return false;
  return arg.properties.some((p) => (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && ts.isIdentifier(p.name) && p.name.text === "method");
}

/** The failures a browser file hears of without noAnswer, and the requests in it that are not plain reads. */
function look(file: string, code: string) {
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const helpers = localHelpers(sf, (body, known) => callsAny(body, new Set(["noAnswer", ...known])));
  const allowed = new Set(["noAnswer", ...helpers]);
  const heard: string[] = [], sent: string[] = [];
  const failure = (n: ts.Node | undefined) => { if (!n || !callsAny(n, allowed)) heard.push((n?.getText() ?? "").slice(0, 80)); };
  const visit = (n: ts.Node) => {
    if (ts.isCatchClause(n)) failure(n);
    if (ts.isCallExpression(n)) {
      const name = calleeName(n.expression);
      if (name === "catch") failure(n.arguments[0]);
      if (name === "then" && n.arguments[1]) failure(n.arguments[1]);
      if (name === "allSettled") heard.push(n.getText().slice(0, 80));
      if (name === "fetch" && hasMethodOption(n.arguments[1])) sent.push(n.getText().slice(0, 80));
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { heard, sent };
}

const DB_WRITES = new Set(["insert", "update", "delete", "withTransaction"]);

function hasDbWrite(node: ts.Node): boolean {
  let found = false;
  const walk = (n: ts.Node) => {
    if (found) return;
    if (ts.isCallExpression(n)) {
      const name = calleeName(n.expression);
      if (name && DB_WRITES.has(name)) { found = true; return; }
    }
    ts.forEachChild(n, walk);
  };
  walk(node);
  return found;
}

function hasThrow(node: ts.Node): boolean {
  let found = false;
  const walk = (n: ts.Node) => {
    if (found) return;
    if (ts.isThrowStatement(n)) { found = true; return; }
    ts.forEachChild(n, walk);
  };
  walk(node);
  return found;
}

/** The failures a server action or API route hears of without handling CommitUnknown / notSaved / UNSURE. */
function lookServer(file: string, code: string) {
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const helpers = localHelpers(sf, handlesUnsureOnServer);
  const heard: string[] = [], writesCaught: string[] = [];
  const failure = (n: ts.Node | undefined) => { if (!n || !handlesUnsureOnServer(n, helpers)) heard.push((n?.getText() ?? "").slice(0, 80)); };
  const visit = (n: ts.Node) => {
    if (ts.isTryStatement(n) && n.catchClause && hasDbWrite(n.tryBlock) && !handlesUnsureOnServer(n.catchClause, helpers) && !hasThrow(n.catchClause)) {
      writesCaught.push(n.catchClause.getText().slice(0, 80));
    }
    if (ts.isCatchClause(n)) failure(n);
    if (ts.isCallExpression(n)) {
      const name = calleeName(n.expression);
      if (name === "catch") failure(n.arguments[0]);
      if (name === "then" && n.arguments[1]) failure(n.arguments[1]);
      if (name === "allSettled") heard.push(n.getText().slice(0, 80));
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { heard, writesCaught };
}

test("whoever hears that something sent has failed says that nobody knows, or is named above with the reason", () => {
  const problems: string[] = [];
  for (const { file, code } of inBrowser) {
    const { heard, sent } = look(file, code);
    if (heard.length !== (OTHER[file]?.length ?? 0)) problems.push(`${file} (heard ${heard.length} vs ${OTHER[file]?.length ?? 0}):\n${heard.join("\n")}`);
    if (sent.length !== (CHANGES[file]?.length ?? 0)) problems.push(`${file} (sent ${sent.length} vs ${CHANGES[file]?.length ?? 0}):\n${sent.join("\n")}`);
  }
  assert.deepEqual(problems, []);
  for (const file of Object.keys({ ...OTHER, ...CHANGES })) assert.ok(inBrowser.some((f) => f.file === file), `${file} is gone`);
});

test("server actions and API routes handle CommitUnknown or an unsure message, or are named in SERVER_OTHER", () => {
  const problems: string[] = [];
  for (const { file, code } of onServer) {
    const { heard, writesCaught } = lookServer(file, code);
    if (writesCaught.length > 0) problems.push(`${file} (writesCaught):\n${writesCaught.join("\n")}`);
    if (heard.length !== (SERVER_OTHER[file]?.length ?? 0)) problems.push(`${file} (heard ${heard.length} vs ${SERVER_OTHER[file]?.length ?? 0}):\n${heard.join("\n")}`);
  }
  assert.deepEqual(problems, []);
  for (const file of Object.keys(SERVER_OTHER)) assert.ok(onServer.some((f) => f.file === file), `${file} is gone`);
});

test("the register sees each way to hear of a failure, cannot be fooled by comments, and covers server actions too", () => {
  const bad = [
    'try { await save(); } catch { say("not saved"); }',
    'try { await save(); } catch { /* noAnswer(e) */ say("noAnswer()"); }',
    'save().catch(() => null);',
    'save().then(ok, () => say("not saved"));',
    'Promise.allSettled([save()]);',
    'fetch("/x", { method: "DELETE" });',
  ].join("\n");
  const good = [
    'const handle = (e: unknown) => say(noAnswer(e, "step.unknown"));',
    'try { await save(); } catch (e) { handle(e); }',
    'save().catch((e) => say(noAnswer(e, "step.unknown")));',
    'save().then(ok);',
    'fetch("/x");',
  ].join("\n");
  assert.deepEqual([look("a.ts", bad), look("a.ts", good)].map((x) => [x.heard.length, x.sent.length]), [[5, 1], [0, 0]]);

  const badServer = [
    'try { await db.insert(t).values({}); } catch { redirect("/?error=failed"); }',
    'try { await db.insert(t).values({}); } catch { /* notSaved() CommitUnknown msg("step.unknown") */ return "failed"; }',
    'Promise.allSettled([db.insert(t).values({})]);',
  ].join("\n");
  const goodServer = [
    'try { await db.insert(t).values({}); } catch { redirect(errorQuery(msg("step.unknown"))); }',
    'await withTransaction(fn).catch(notSaved(msg("save.failed")));',
    'try { await work(); } catch (e) { if (e instanceof CommitUnknown) return unsure(); }',
  ].join("\n");
  const badS = lookServer("s.ts", badServer), goodS = lookServer("s.ts", goodServer);
  assert.deepEqual([[badS.heard.length, badS.writesCaught.length], [goodS.heard.length, goodS.writesCaught.length]], [[3, 2], [0, 0]]);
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
