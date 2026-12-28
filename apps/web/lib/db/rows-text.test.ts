// A row holds the time it was written, and "12.832Z" contains "2.83": a test that looks for a number in the text of whole
// rows fails now and then for no reason. So does one whose number is in a random id. Such a test takes the text from rowsText, which leaves both out.
import { rowsText } from "./test-db";
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const LIB = fileURLToPath(new URL("..", import.meta.url));

/** What is between the bracket that opens at `from` and the one that closes it. */
function inBrackets(code: string, from: number) {
  let depth = 0, end = from;
  do { depth += code[end] === "(" ? 1 : code[end] === ")" ? -1 : 0; end++; } while (depth && end < code.length);
  return code.slice(from + 1, end - 1);
}
/** Whether it looks for a bare number, written in place or as a constant. */
const seeksNumber = (code: string) => [...code.matchAll(/\.includes\((?:"([^"]*)"|(\w+))\)/g)]
  .some(([, text, name]) => /^[\d.]+$/.test(text ?? code.match(new RegExp(`\\b${name} = "([^"]*)"`))?.[1] ?? ""));
/** Awaited rows made into text as they are, directly or in a list. */
const rowsAsText = (code: string) => [...code.matchAll(/JSON\.stringify(?=\()/g)]
  .filter((m) => /(?:^\(*|[[,:]\s*)await\b/.test(inBrackets(code, m.index + m[0].length)))
  .map((m) => code.slice(0, m.index).split("\n").length);

test("the text of rows has no time and no id, and everything else", () => {
  const row = { id: "c777046b-96d3-432f-8bdb-9c8c166df1f9", at: new Date("2026-01-01T00:00:12.832Z"), price: "2.83", text: "777 c777046b" };
  assert.equal(rowsText([row]), '[{"price":"2.83","text":"777 c777046b"}]');
});

test("a test that looks for a number in stored rows takes their text from rowsText", () => {
  const files = readdirSync(LIB, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".test.ts")).map((f) => ({ f, code: readFileSync(LIB + f, "utf8") }));
  const seeking = files.filter(({ code }) => code.includes("/test-db") && seeksNumber(code));
  assert.ok(seeking.length, "no test looks for a number in stored rows any more: delete this one");
  assert.deepEqual(seeking.flatMap(({ f, code }) => rowsAsText(code).map((line) => `${f}:${line}`)), [], "use rowsText from db/test-db in place of JSON.stringify");
});
