// The rule that keeps the next date on a page from being written in the server's time zone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

const cwd = fileURLToPath(new URL("..", import.meta.url));
const eslint = new ESLint({ cwd, overrideConfigFile: "lint-rules.config.mjs", allowInlineConfig: false });
const told = async (code: string, filePath = "app/(admin)/new/page.tsx") => (await eslint.lintText(code, { filePath }))[0].messages.map((m) => m.message).join("\n");

test("a date written without a time zone is refused, with what to use", async () => {
  for (const code of [
    "export const a = (d) => d.toLocaleDateString(\"en-CA\");",
    "export const a = (d) => d?.toLocaleTimeString();",
    "export const a = (d) => d.toLocaleDateString(\"en\", { month: \"short\" });",
    "export const a = (d) => d.toLocaleDateString(\"en\", { timeZone: undefined });",
    "export const a = (d, options) => d.toLocaleDateString(\"en\", options);",
    "export const a = (d) => d.toDateString();",
    "export const a = new Date().toLocaleString();",
    "export const a = (row) => row.createdAt.toLocaleString(\"zh-CN\");",
    "export const a = (row) => row[\"createdAt\"].toLocaleString();",
    "export const a = (d: Date) => d.toLocaleString();",
    "export const a = (d: Date | null) => d?.toLocaleString();",
    "export const a = (ms) => { const x = new Date(ms); return x.toLocaleString(); };",
    "export const a = (x) => x.toLocaleString(\"en-GB\", { day: \"numeric\", hour12: false });",
    "export const a = (x) => x.toLocaleString(\"en-GB\", { dateStyle: \"short\" });",
    "export const a = (d) => new Intl.DateTimeFormat(\"en\").format(d);",
    "export const a = (d) => Intl.DateTimeFormat(\"en\", { month: \"short\" }).format(d);",
    "const Format = Intl.DateTimeFormat;\nexport const a = (d) => new Format().format(d);",
    "const { DateTimeFormat } = Intl;\nexport const a = (d) => new DateTimeFormat().format(d);",
  ]) assert.match(await told(code), /^Write dates with fmtDate/, code);
});

test("numbers, and dates with a time zone, pass", async () => {
  for (const code of [
    "export const a = (phase) => phase.chars.toLocaleString();",
    "export const a = (n: number) => n.toLocaleString(\"en-US\", { maximumFractionDigits: 2 });",
    "export const a = (n) => new Intl.NumberFormat(\"en\").format(n);",
    "export const a = (d, timeZone) => d.toLocaleDateString(\"en-CA\", { timeZone });",
    "export const a = (d: Date, zone) => d.toLocaleString(\"en\", { month: \"short\", timeZone: zone });",
    "export const a = (d, zone) => new Intl.DateTimeFormat(\"en\", { timeZone: zone }).format(d);",
  ]) assert.equal(await told(code), "", code);
});

test("a day or an hour taken in the server's time zone is refused, with what to use", async () => {
  for (const code of [
    "export const a = (d) => d.setHours(0, 0, 0, 0);",
    "export const a = (d) => { d.setDate(d.getUTCDate() - 7); return d; };",
    "export const a = (row) => row.createdAt.getHours();",
    "export const a = (d) => d?.getMinutes();",
    "export const a = (d) => d[\"getDay\"]();",
    "export const a = (d) => d.getMonth() + 1;",
    "export const a = (d) => d.setFullYear(2027);",
    "export const a = (y, m) => new Date(y, m, 1);",
    "export const a = (parts) => new Date(...parts);",
    "export const a = (day) => new Date(`${day}T23:59:59`);",
    "export const a = Date.parse(\"2026-12-23T08:00\");",
  ]) assert.match(await told(code), /^This is a day or time in the server's zone/, code);
  assert.match(await told("export const a = (day) => new Date(`${day}T00:00:00`);", "lib/form-fields.ts"), /^This is/, "only the one line there is let through");
});

test("UTC, moments and lengths of time pass", async () => {
  for (const code of [
    "export const a = (d) => { d.setUTCDate(d.getUTCDate() - 7); return d.getUTCHours(); };",
    "export const a = (d) => new Date(d.getTime() + 60_000);",
    "export const a = (y, m) => new Date(Date.UTC(y, m, 1));",
    "export const a = (day) => [new Date(day), new Date(\"2026-12-23\"), new Date()];",
    "export const a = (day) => [new Date(`${day}T23:59:59Z`), new Date(\"2026-12-23T08:00:00+08:00\")];",
    "export const a = () => { const [date, setDate] = useState(\"\"); setDate(date); };",
  ]) assert.equal(await told(code), "", code);
});
