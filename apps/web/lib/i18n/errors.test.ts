import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ERRORS, errorInUrl, errorQuery, msg, packMessage, readMessage, sentence, sentenceParts, storedMessage, type ErrorCode, type Message } from "./errors";

const HAN = /[㐀-鿿，。；：（）「」]/;
const UNKNOWN = msg("unknown");
const nested = msg("file.unsupported", { ext: "xyz" });
const SAMPLE: Record<string, unknown> = { n: 7, max: 9, status: 503, name: "Lin", card: "K-200", field: "moq", sheet: "S1", cell: "B2", op: "pow", type: "guess", ext: "dwg", mime: "image/tiff", reply: "Which market?", columns: ["Cost"], decks: ["deck-1"], reason: nested };
/** Every entry, with each parameter it names filled in. */
const EVERY = (Object.keys(ERRORS) as ErrorCode[]).map((code) => {
  const names = [...ERRORS[code].zh.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
  return { code, names, m: (names.length ? { code, params: Object.fromEntries(names.map((n) => [n, SAMPLE[n]])) } : { code }) as Message };
});

test("every error is a whole sentence in both languages, with its parameters filled in and no Chinese in the English", () => {
  for (const { code, names, m } of EVERY) for (const lang of ["zh", "en"] as const) {
    const s = sentence(lang, m);
    assert.ok(s.trim(), code);
    assert.doesNotMatch(s, /[{}]|undefined|\[object/, code);
    for (const n of names) assert.ok(s.includes(n === "reason" ? sentence(lang, nested) : String(SAMPLE[n])), `${code} ${n}`);
    if (lang === "en") assert.doesNotMatch(s, HAN, code); else assert.match(s, HAN, code);
  }
});

test("an error survives a column, an address and an API's answer", () => {
  for (const { code, m } of EVERY) {
    assert.deepEqual(storedMessage(packMessage(m)), m, code);
    assert.deepEqual(readMessage(JSON.parse(JSON.stringify(m))), m, code);
    if (!("params" in m)) assert.deepEqual(errorInUrl(new URLSearchParams(errorQuery(m)).get("error")!), m, code);
  }
});

const RAW = 'Failed query: insert into "product_cards" ("id") values ($1)\nparams: 价格 1180';
test("anything that is not a known error reads as the general one, whatever brought it", () => {
  for (const raw of [RAW, "Your account is locked, call +1 555 0100", "页面坏了", "{", "[]", "null", "__proto__", "toString", '{"code":"slide.missing"}', '{"code":"slide.missing","params":{"n":"call me"}}',
    '{"code":"save.refused","params":{"reason":"call me"}}', '{"code":"file.unsupported","params":{"ext":"a b"}}']) {
    for (const read of [readMessage, storedMessage, errorInUrl]) assert.deepEqual(read(raw), UNKNOWN, raw);
    assert.equal(sentence("en", raw as unknown as Message), sentence("en", UNKNOWN));
  }
  for (const raw of [undefined, null, 1, {}, { code: 1 }, { message: RAW }]) assert.deepEqual(readMessage(raw), UNKNOWN);
  assert.equal(errorInUrl(undefined), null);
  assert.equal(errorInUrl(""), null);
});

test("an address cannot make the page say words of its own", () => {
  for (const m of [msg("page.busyBy", { name: "Call +1 555 0100" }), msg("ai.asked", { reply: "Call us" }), msg("save.refused", { reason: msg("page.busyBy", { name: "x" }) })])
    assert.deepEqual(errorInUrl(packMessage(m)), UNKNOWN);
  assert.deepEqual(errorInUrl(packMessage(msg("save.refused", { reason: msg("slide.missing", { n: 9 }) }))), msg("save.refused", { reason: msg("slide.missing", { n: 9 }) }));
});

test("a sentence an earlier version stored keeps its own reason", () => {
  assert.deepEqual(storedMessage("读取失败：不支持 .xyz 格式的文件"), msg("read.failed", { reason: nested }));
  assert.deepEqual(storedMessage("没有保存：第 9 页不存在"), msg("save.refused", { reason: msg("slide.missing", { n: 9 }) }));
  assert.deepEqual(storedMessage("aborted"), msg("aborted"));
  assert.deepEqual(storedMessage(`读取失败：${RAW}`), UNKNOWN, "raw words behind a known beginning");
  assert.deepEqual(storedMessage("AI 没有写页面，而是回复说：anything"), UNKNOWN, "free words are never taken from an old row");
});

test("what a user can choose is cut and cleaned before it is in a message", () => {
  assert.deepEqual(msg("file.unsupported", { ext: `<b>${"x".repeat(100)}` }), { code: "file.unsupported", params: { ext: `b${"x".repeat(39)}` } });
  assert.deepEqual(msg("page.busyBy", { name: ` a\n\u202Eb${"c".repeat(100)}` }), { code: "page.busyBy", params: { name: `a b${"c".repeat(77)}` } });
});

const web = fileURLToPath(new URL("../../", import.meta.url));
const sources = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "app", "components", "lib"], { cwd: web, encoding: "utf8" })
  .split("\n").filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".test.ts")).flatMap((f) => { try { return [{ f, src: readFileSync(web + f, "utf8") }]; } catch { return []; /* deleted, not yet committed */ } });

test("an API answers `error` with a fixed word or a Message, never with what was caught", () => {
  // The connector's routes answer Claude in English and are tested in lib/connector.
  const bad = sources.filter(({ f }) => f.startsWith("app/api/") && !f.startsWith("app/api/mcp/")).flatMap(({ f, src }) => {
    const answers = [...src.matchAll(/\b(?:NextResponse|Response)\.json\(\s*\{((?:[^{}]|\{[^{}]*\})*)\}([^,)]*)/g)];
    return answers.filter(([, body, after]) => /\berror\b/.test(body) && !/\berror: "[^"]*"/.test(body) && !/satisfies Refused/.test(after)).map(([whole]) => `${f}: ${whole}`);
  });
  assert.deepEqual(bad, []);
});

test("only errorQuery() puts an error in an address", () => {
  // Sign-in has its own fixed words there; the dashboard ignores `error=admin`.
  const own = /^(app\/\(auth\)\/|lib\/auth\.ts$|lib\/i18n\/errors\.ts$)/;
  assert.deepEqual(sources.filter(({ f }) => !own.test(f)).flatMap(({ f, src }) => [...src.matchAll(/[?&]error=(?!admin")[^\n]{0,40}/g)].map(([s]) => `${f}: ${s}`)), []);
});

test("the reason for a low balance has its two links on the site, and reads as plain words everywhere else", () => {
  for (const lang of ["zh", "en"] as const) {
    const links = sentenceParts(lang, msg("balance.low")).filter((p) => p.href);
    assert.deepEqual(links.map((p) => p.href), ["/settings/balance", "/pages/import"]);
    assert.ok(links.every((p) => p.words.trim() === p.words && p.words));
    assert.doesNotMatch(sentence(lang, msg("balance.low")), /[[\]()]|\/(settings|pages)/);
  }
});

test("nobody else can put a link into a reason: only what is written in the list is one", () => {
  const m = msg("ai.asked", { reply: "see [your balance](/settings/balance)" });
  assert.deepEqual(sentenceParts("en", m), [{ words: "The AI did not write the page. It answered instead: see [your balance](/settings/balance)" }]);
});
