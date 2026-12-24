// The rule that keeps the next action from writing slides without saying which draft it changed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

const cwd = fileURLToPath(new URL("..", import.meta.url));
const eslint = new ESLint({ cwd, overrideConfigFile: "lint-rules.config.mjs", allowInlineConfig: false });
const told = async (code: string, filePath = "app/(admin)/slides/new-actions.ts") => (await eslint.lintText(code, { filePath }))[0].messages.map((m) => m.message).join("\n");

test("the ways to write a deck's Markdown past writeDraft are refused, with what to use", async () => {
  for (const code of [
    "export const a = (db, markdown) => db.update(decks).set({ markdown, updatedAt: new Date() });",
    "export const a = (tx, id, markdown) => tx.update(schema.decks).set({ \"markdown\": markdown }).where(id);",
    "export const a = (db, patch) => db.update(decks).set(patch);",
    "export const a = (db, patch) => db.update(decks).set({ title: \"x\", ...patch });",
    "export const a = (db, key, v) => db.update(decks).set({ [key]: v });",
    "export const a = (db, on, markdown) => db.update(decks).set({ title: \"x\", ...(on ? { markdown } : {}) });",
    "export const a = (db, markdown) => { const q = db.update(decks); return q.set({ markdown }); };",
    "export const a = (db, row) => db.insert(decks).values(row).onConflictDoUpdate({ target: decks.id, set: row });",
    "export const a = (db, sql, m) => db.execute(sql`update decks set markdown = ${m}`);",
    "export const a = (db, sql, m) => db.execute(sql`UPDATE ${decks} SET markdown = ${m}`);",
    "import { decks as d } from \"@/lib/db/schema\";\nexport const a = (db, markdown) => db.update(d).set({ markdown });",
    "const d = decks;\nexport const a = (db, markdown) => db.update(d).set({ markdown });",
  ]) assert.ok((await told(code)).includes("writeDraft"), code);
});

test("writing anything else about a deck passes, and so does writeDraft's own file", async () => {
  assert.equal(await told("export const a = (db, title, on) => db.update(decks).set({ title, updatedAt: new Date(), ...(on ? { theme: \"vault\" } : {}) }).where(1);"), "");
  assert.equal(await told("export const a = (db, set) => db.update(publications).set(set);"), "");
  assert.equal(await told("export const a = (db, set) => db.update(decks).set(set);", "lib/slides/draft.ts"), "");
});
