// The product is called Allpage. The rule that keeps its former name from where people read, and the same check for what
// `npm run lint:rules` does not reach: the slides builder, the CLI, the examples and the documents in use.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

const cwd = fileURLToPath(new URL("..", import.meta.url));
const eslint = new ESLint({ cwd, overrideConfigFile: "lint-rules.config.mjs", allowInlineConfig: false });
const told = async (filePath: string, code: string) =>
  (await eslint.lintText(code, { filePath }))[0].messages.filter((m) => m.fatal || m.ruleId === "webdeck-name/one-name").map((m) => `${m.line}: ${m.message}`);

test("the former name is refused wherever people could read it", async () => {
  for (const [file, code] of [
    ["components/new.tsx", "export const A = () => <p>Welcome to WebDeck</p>;"],
    ["components/new.tsx", "export const A = () => <span>webdeck.</span>;"],
    ["components/new.tsx", 'export const A = () => <a aria-label="WebDeck home" />;'],
    ["lib/new.ts", "export const mail = (to: string) => `<p>${to}, sign in to WebDeck</p>`;"],
    ["lib/i18n/dict/new.ts", 'export const D = { "WebDeck 首页": "Home" };'],
    ["lib/i18n/dict/new.ts", 'export const D = { WebDeck首页: "Home" };'],
    ["lib/webhook.ts", 'export const ROBOT_KEYWORD = "WebDeck";'],
    ["lib/i18n/errors.ts", 'export const E = { zh: "WebDeck 内部出错" };'],
    ["components/api-tokens.tsx", "export const command = (to: string) => `claude mcp add --transport http webdeck ${to}`;"],
    ["lib/connector/protocol.ts", 'export const INSTRUCTIONS = "WebDeck makes web pages. $WEBDECK_TOKEN holds the token.";'],
    ["lib/connector/protocol.ts", 'export const INSTRUCTIONS = "Put it in $WEBDECK_KEY.";'],
    ["lib/new.ts", 'export const curl = "Bearer $WEBDECK_TOKEN";'],
    ["app/(admin)/settings/account/page.tsx", 'export const hint = "请选「自定义关键词：WebDeck」。";'],
  ]) assert.equal((await told(file, code)).length, 1, code);
});

test("names the program goes by, comments and the listed exceptions pass", async () => {
  for (const [file, code] of [
    ["lib/new.ts", '// WebDeck\nimport { esc } from "@webdeck/deck";\nexport const key = "webdeck:draft", html = esc("Allpage");'],
    ["lib/author.ts", 'export const old = "WebDeck user";'],
    ["lib/connector/protocol.ts", 'export const info = { name: "webdeck", title: "Allpage", say: "Bearer $WEBDECK_TOKEN" };'],
  ]) assert.deepEqual(await told(file, code), [], code);
});

const root = fileURLToPath(new URL("../../../", import.meta.url));
const read = (path: string) => readFileSync(root + path, "utf8");

test("the slides builder and the CLI do not have it in what they make", async () => {
  const builder = readdirSync(`${root}packages/deck/src`).filter((f) => f.endsWith(".ts") && !/\.(test|generated)\.ts$/.test(f)).map((f) => `packages/deck/src/${f}`);
  assert.ok(builder.length > 3);
  // in lower case it is the command, the runtime's object and its events
  for (const path of [...builder, "cli/webdeck.mjs", "runtime/webdeck.js"]) assert.deepEqual(await told(`lib/read-from-elsewhere${path.slice(path.lastIndexOf("."))}`, read(path).replaceAll("webdeck", "deck")), [], path);
});

test("the AI is not told it in the notes on a theme", () => {
  const notes = readdirSync(`${root}themes`, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith("design.md")).map((f) => `themes/${f.replaceAll("\\", "/")}`);
  assert.ok(notes.length > 5);
  for (const path of [...notes, "packages/deck/src/designs.generated.ts"]) assert.doesNotMatch(read(path), /WebDeck/, path);
});

test("the guide for connecting AI apps gives a connection the present name", () => {
  assert.doesNotMatch(read("docs/connect-ai-apps.md"), /(?<![\w/-])webdeck(?![\w/])/);
});

test("neither do the examples, the theme list and the documents in use", () => {
  const examples = readdirSync(`${root}examples`, { recursive: true, encoding: "utf8" }).filter((f) => /\.(md|html)$/.test(f)).map((f) => `examples/${f}`);
  assert.ok(examples.length > 2);
  // the runtime inside an example starts with a comment that says what it is
  for (const path of [...examples, "themes/index.json", "themes/README.md", "README.md", "AGENTS.md", "docs/connect-ai-apps.md", "docs/deploy-vercel.md"]) assert.doesNotMatch(read(path).replace(/\/\*[^]*?\*\//g, ""), /WebDeck/, path);
});
