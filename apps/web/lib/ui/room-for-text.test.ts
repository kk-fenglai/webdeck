import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

const eslint = new ESLint({ cwd: fileURLToPath(new URL("../..", import.meta.url)), overrideConfigFile: "lint-rules.config.mjs", allowInlineConfig: false });
const refused = async (jsx: string) => (await eslint.lintText(`export const Row = ({ a, b }) => ${jsx};`, { filePath: "components/new.tsx" }))[0].messages.map((m) => m.message).join("\n");

test("lint refuses a text that a wrapping row can squeeze to a strip", async () => {
  for (const jsx of [
    '<div className="flex flex-wrap"><p className="min-w-0 flex-1">{a}</p>{b}</div>',
    '<div className="flex flex-wrap">{a && <p className="flex-1">{a}</p>}{b}</div>',
    '<div className={`flex flex-wrap ${b}`}><p className={a ? "min-w-0 flex-1" : ""}>{a}</p></div>',
  ]) assert.match(await refused(jsx), /^Give this a least width/, jsx);
});

test("lint lets a text be that has a least width, its own width, or a row that does not wrap", async () => {
  for (const jsx of [
    '<div className="flex flex-wrap"><p className="min-w-40 flex-1">{a}</p>{b}</div>',
    '<div className="flex flex-wrap"><p className="flex-auto">{a}</p>{b}</div>',
    '<div className="flex"><p className="min-w-0 flex-1">{a}</p>{b}</div>',
    '<div className="flex flex-wrap"><div className="min-w-40"><div className="flex"><p className="min-w-0 flex-1">{a}</p></div></div></div>',
  ]) assert.equal(await refused(jsx), "", jsx);
});
