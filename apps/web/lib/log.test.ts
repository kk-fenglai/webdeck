// The one way to the server log: what it writes, and that nothing else in the server's code can write there.
import "./connector/test-env";
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { format } from "node:util";
import { ESLint } from "eslint";
import { sendEmail } from "./email";
import { mailHtml } from "./markup";
import { logFailure, UserError, type At } from "./errors";
import { msg } from "./i18n/errors";

const LEAK = /MARK|select |params|@/;

async function logged<T>(run: () => T | Promise<T>): Promise<{ result: T; log: string }> {
  const lines: string[] = [];
  const spies = (["error", "warn", "log"] as const).map((k) => mock.method(console, k, (...a: unknown[]) => { lines.push(format(...a)); }));
  try { return { result: await run(), log: lines.join("\n") }; } finally { spies.forEach((s) => s.mock.restore()); }
}

const refused = Object.assign(new Error("MARK-message"), { severity: "ERROR", code: "23505", table: "users", detail: "Key (email)=(MARK@example.com)" });
const query = Object.assign(new Error("Failed query: select MARK\nparams: MARK@example.com\n    at MARK (MARK.js:1:1)", { cause: refused }), { query: "select MARK", params: ["MARK@example.com"] });

test("a failure is logged with its kind, its SQLSTATE and its place, without its words", async () => {
  const { log } = await logged(() => logFailure("page doc", query, { deck: "d-1", ms: 12 }));
  assert.doesNotMatch(log, LEAK);
  const [, step, line] = log.match(/^(\[webdeck\] page doc) (.*)$/)!;
  assert.equal(step, "[webdeck] page doc");
  const { stack, ...rest } = JSON.parse(line);
  assert.deepEqual(rest, { deck: "d-1", ms: 12, error: "Error", sqlstate: "23505", table: "users" });
  assert.match(stack[0], /^at .*log\.test\.ts:\d+:\d+/);
});

test("a reason meant for the person is logged as its code", async () => {
  assert.match((await logged(() => logFailure("connector", new UserError(msg("file.unsupported", { ext: "MARK" }))))).log, /"said":"file\.unsupported"/);
});

test("a sentence, an address or a link in the place of an id is not written", async () => {
  for (const deck of [query.message, "MARK@example.com", "https://example.com/api/auth/callback/resend?token=MARK", "MARK ".repeat(50), "MARK".repeat(50)]) {
    assert.match((await logged(() => logFailure("page doc", query, { deck }))).log, /"deck":"\?"/);
  }
});

test("the types refuse an error's words, an object, a field and a step of one's own", () => {
  const e = query as Error;
  const wrong = () => {
    // @ts-expect-error -- not a field
    logFailure("page doc", e, { message: e.message });
    // @ts-expect-error -- not a known stage
    logFailure("page doc", e, { stage: e.message });
    // @ts-expect-error -- an object
    logFailure("page doc", e, { deck: { id: "d", title: "MARK" } });
    // @ts-expect-error -- not a known step
    logFailure(`page ${e.message}`, e);
  };
  assert.ok(wrong satisfies () => void);
  assert.ok({ deck: "d" } satisfies At);
});

test("without a mail key: printed on one's own machine, never on Vercel, where it counts as not sent", async () => {
  const before = { key: process.env.RESEND_API_KEY, vercel: process.env.VERCEL };
  const restore = (name: string, v: string | undefined) => { if (v === undefined) delete process.env[name]; else process.env[name] = v; };
  const ends = { sent: () => "sent", notSent: (why: string) => `not sent: ${why}`, unsure: (why: string) => `unsure: ${why}` };
  const mail = { to: "MARK@example.com", subject: "MARK-subject", html: mailHtml`MARK-html`, text: "http://localhost/api/auth/callback/resend?token=MARK" };
  try {
    delete process.env.RESEND_API_KEY;
    process.env.VERCEL = "1";
    assert.deepEqual(await logged(() => sendEmail(mail, ends)), { result: "not sent: not configured", log: "[webdeck] mail is not configured: RESEND_API_KEY is not set" });
    delete process.env.VERCEL;
    const own = await logged(() => sendEmail(mail, ends));
    assert.equal(own.result, "sent");
    assert.equal(own.log, `\n[webdeck mail → ${mail.to}] ${mail.subject}\n${mail.text}\n`);
  } finally { restore("RESEND_API_KEY", before.key); restore("VERCEL", before.vercel); }
});

const web = fileURLToPath(new URL("..", import.meta.url));
const lint = (config: string) => new ESLint({ cwd: web, overrideConfigFile: config, allowInlineConfig: false });

test("lint refuses every other way to the log in a new file, and says what to use", async () => {
  const eslint = lint("lint-rules.config.mjs");
  const refusedIn = async (filePath: string, code: string) => (await eslint.lintText(code, { filePath }))[0]?.messages.map((m) => m.message).join("\n") ?? "";
  for (const code of ["console.error(e);", "console.log(1);", "const { warn } = console;", "globalThis.console.info(1);", "run().catch(console.error);", "process.stdout.write(x);",
    "// eslint-disable-next-line no-restricted-globals\nconsole.error(e);"]) {
    for (const file of ["app/api/new/route.ts", "lib/new.ts", "components/new.tsx", "proxy.ts"]) assert.match(await refusedIn(file, code), /Use logFailure from @\/lib\/errors/, `${file}: ${code}`);
  }
  assert.equal(await refusedIn("lib/errors.ts", "console.error(1);"), "");
  for (const code of ['import { extractText } from "unpdf";', 'const u = await import("unpdf");', 'import * as p from "pdfjs-dist/legacy/build/pdf.mjs";']) {
    assert.match(await refusedIn("lib/new.ts", code), /Read PDFs with pdfContent/, code);
  }
});

test("nothing in the server's code writes to the log, or asks another service, by itself", async () => {
  const results = await lint("lint-rules.config.mjs").lintFiles(["app", "lib", "components", "*.ts"]);
  assert.ok(results.length > 200, `${results.length} files`);
  assert.deepEqual(results.flatMap((r) => r.messages.map((m) => `${r.filePath}:${m.line} ${m.message}`)), []);
});
