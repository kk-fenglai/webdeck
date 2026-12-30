// Deleting a project deletes the files uploaded only for it, for good. Whoever deletes one is told so first: on screen by
// the question, and through Claude by the description of its tool.
import "./connector/test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { deleteProject } from "@/components/studio/delete-project";
import { makeT } from "./i18n/core";
import { msg } from "./i18n/errors";

const SAYS = {
  zh: "只在这个工程里用的上传文件也会永久删掉，知识库里的文件不会。",
  en: "Files uploaded only for this project are deleted for good too. Knowledge base files are not.",
};

for (const lang of ["zh", "en"] as const) test(`${lang}: the question says what becomes of the files, and nothing is deleted without a yes`, async () => {
  const asked: string[] = [], alerts: string[] = [];
  let yes = false, deleted = 0;
  Object.assign(globalThis, { window: { confirm: (q: string) => { asked.push(q); return yes; }, alert: (a: string) => alerts.push(a) } });
  const ask = () => deleteProject({ t: makeT(lang), lang, question: "Q?", run: async () => { deleted++; return { ok: false, error: msg("forbidden") }; } });
  await ask();
  assert.deepEqual([asked, deleted], [[`Q?\n\n${SAYS[lang]}`], 0]);
  yes = true;
  await ask();
  assert.deepEqual([deleted, alerts.length], [1, 1]);
});

const WEB = fileURLToPath(new URL("..", import.meta.url));
const SOURCES = ["app", "components", "lib"].flatMap((dir) => readdirSync(`${WEB}${dir}`, { recursive: true, encoding: "utf8" }).map((f) => `${dir}/${f}`))
  .filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".test.ts")).map((file) => ({ file, code: readFileSync(WEB + file, "utf8") }));

/** Everything that deletes a whole project: the function that does, and the tool Claude calls it with if no screen does. */
const DELETES: Record<string, { action: string; tool?: string }> = {
  "app/(admin)/slides/actions.ts": { action: "deleteReport" },
  "app/(admin)/pages/actions.ts": { action: "deletePage" },
  "lib/connector/pages.ts": { action: "deletePage", tool: "delete_page" },
};

const deletes = (code: string) => /\bdeleteSpaceDeck\(/.test(code);

test("every way to delete a project says what becomes of its files; a new one is named here first", async () => {
  const { answer } = await import("./connector/protocol");
  const { result } = await answer({ id: 1, method: "tools/list" }, { tokenId: "a token" } as never, () => {}) as { result: { tools: { name: string; description: string }[] } };
  const callers = SOURCES.filter(({ file, code }) => file !== "lib/slides/delete.ts" && deletes(code));
  assert.deepEqual(callers.map((s) => s.file).sort(), Object.keys(DELETES).sort());
  for (const [from, { action, tool }] of Object.entries(DELETES)) {
    const actions = callers.find((s) => s.file === from)!.code.split(/^export /m).filter(deletes);
    assert.deepEqual(actions.map((part) => part.match(/^async function (\w+)/)?.[1]), [action], from);
    if (tool) {
      const tools = SOURCES.find((s) => s.file === "lib/connector/protocol.ts")!.code.split(/^  tool\(/m).slice(1).filter((part) => new RegExp(`\\b${action}\\(`).test(part));
      assert.deepEqual(tools.map((part) => part.match(/name: "(\w+)"/)?.[1]), [tool]);
      assert.ok(result.tools.find((x) => x.name === tool)!.description.includes(SAYS.en), `${tool} does not say what becomes of the files`);
      continue;
    }
    const module = `@/${from.replace(/\.ts$/, "")}`;
    const screens = SOURCES.filter(({ code }) => code.includes(`"${module}"`) && new RegExp(`\\b${action}\\b`).test(code));
    assert.ok(screens.length, `${action} is on no screen`);
    for (const { file, code } of screens) {
      const outside = code.replace(/^import [^;]*;/gm, "").replace(/\bdeleteProject\(\{[^;]*;/g, "");
      assert.doesNotMatch(outside, new RegExp(`\\b${action}\\b`), `${file}: delete a project with deleteProject (components/studio/delete-project.ts), which says what becomes of its files`);
    }
  }
});
