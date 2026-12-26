// The rule that keeps the next way into a studio's text from passing for the person's own step, which undo would take back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

const cwd = fileURLToPath(new URL("..", import.meta.url));
const eslint = new ESLint({ cwd, overrideConfigFile: "lint-rules.config.mjs", allowInlineConfig: false });
const STUDIO = "components/slides-studio.tsx", HOOK = "components/studio/use-draft.ts";
const told = async (code: string, filePath: string) => (await eslint.lintText(code, { filePath }))[0].messages.map((m) => m.message).join("\n");
const real = (file: string) => readFileSync(cwd + file, "utf8");
/** The real file with `added` before its first line that begins with `before`. */
const withThis = (file: string, before: string, added: string) => { const code = real(file); assert.ok(code.includes(before), before); return code.replace(before, `${added}\n${before}`); };

test("a new way to put somebody else's text into the studio is refused, with what to use", async () => {
  for (const [file, code] of [
    [STUDIO, withThis(STUDIO, "  const deleteSlide =", "  const translated = async () => { draft.ownEdit(await translate(markdown), { kind: \"whole\" }); };")],
    [STUDIO, withThis(STUDIO, "  const deleteSlide =", "  const { ownEdit } = draft;")],
    [STUDIO, withThis(STUDIO, "  const deleteSlide =", "  const polish = async () => editInPreview(await better(markdown), \"whole\");")],
    [STUDIO, real(STUDIO).replace("draft.replaced(payload.markdown, payload.mark, \"ai\")", "draft.ownEdit(payload.markdown, { kind: \"whole\" })")],
    [HOOK, withThis(HOOK, "  const live =", "  const pushed = (text: string) => put(now.current.ownStep(text, { kind: \"whole\", at: 0 }));")],
    [HOOK, withThis(HOOK, "  const live =", "  const pushed = (next: UndoRecord) => setRecord(next);")],
    ["components/studio/use-push.ts", "import { UndoRecord } from \"@/lib/slides/undo-record\";\nexport const a = (text) => UndoRecord.start(text);"],
  ]) assert.ok((await told(code, file)).includes("undo record"), code.slice(0, 200));
});

test("the studio as it is passes", async () => {
  for (const file of [STUDIO, HOOK, "components/deck-editing.ts", "components/deck-preview.tsx", "components/studio/undo-buttons.tsx"]) assert.equal(await told(real(file), file), "", file);
});

test("a text cannot be put past the record: the type of one is made only by the record itself", () => {
  const code = real("lib/slides/undo-record.ts");
  assert.match(code, /private constructor\(/);
  assert.match(code, /private readonly steps/);
  assert.match(real(HOOK), /markdown: record\.text,/);
});
