// Temporary. mutate.mjs <part> <of>: takes one piece of the fix out at a time and runs the tests and the walk, one of which has to fail each time. Those with no cases are for the tests alone.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const [part, of] = process.argv.slice(2).map(Number);
const C = "apps/web/components/", L = "apps/web/lib/";
const PAGE = C + "deck-preview.tsx", EDIT = C + "deck-editing.ts", STUDIO = C + "slides-studio.tsx", PANEL = C + "slides-data-panel.tsx", DRAFT = C + "studio/use-draft.ts", CARRY = L + "slides/carry.ts", MERGE = L + "slides/merge-draft.ts", BOX = L + "slides/text-box.ts";
const NEW = "changed above|the line typed in|slide is deleted|box emptied|repeated line|answer is on its way";
/** `carry` as it was. */
const OLD = `export function carry(before: string, text: string, now: string): string | null {
  const typed = change(before, text), theirs = change(before, now);
  const end = theirs.start + theirs.text.length;
  const [start, stop] = shiftRange([typed.start, typed.end], theirs) ?? [end, end];
  return applySplice(now, { start, end: stop, text: typed.text });
}
`;
/** What is taken out, from which file, what stands there and what then, and the cases of the walk it is for. */
const PIECES = [
  ["nothing", null, "", "", "."],
  ["the page is compared with the newest text", PAGE, "page.text === edit.latest", "page.text === edit.source", "page"],
  ["no other page while the caret is in a block", PAGE, "const kept = !!busy && !edit?.replacing;", "const kept = false;", "page"],
  ["a page that is ready does not take the place of one typed in", PAGE, "const stays = busyNow.current &&", "const stays = false && busyNow.current &&", "page"],
  ["both of the last two", PAGE, [["const kept = !!busy && !edit?.replacing;", "const kept = false;"], ["const stays = busyNow.current &&", "const stays = false && busyNow.current &&"]], null, "page"],
  ["a page is known as soon as it stands there", PAGE, "  useLayoutEffect(() => { click", "  useEffect(() => { click", "^box: (nothing|the text)", "webkit"],
  ["the page stays from the moment it is touched", EDIT, "    tell(el);\n  }, true);", "  }, true);", "on its way|again just then"],
  ["another window is no end of the typing", EDIT, "if (el && doc.activeElement === el && !win.parent.document.hasFocus()) return;", "", "another window"],
  ["undo changes the block with the caret", PAGE, "edited.current?.take(page.text, edit.source, html)", '("elsewhere" as string)', "undo"],
  ["take: nothing typed since is replaced", EDIT, 'if (md !== shown || composing) return "later";', "", "undo"],
  ["take: the space at the end stays", EDIT, "if (room &&", "if (false &&", "undo"],
  ["an edit goes on top of the newest text", DRAFT, "editOver(over, next, now.current.text)", "({ merged: next } as ReturnType<typeof editOver>)", "colleague|loaded again"],
  ["saved is not said while something is loose", STUDIO, 'draft.state === "saved" && !loose', 'draft.state === "saved"', "composing"],
  ["a question before leaving while something is loose", DRAFT, "else if (!told.current.loose(now.current.text)) return;", "else return;", "^data"],
  ["the page can be typed in while the AI writes for a colleague", STUDIO, "const editable = canEdit && canDownload;", "const editable = canEdit && canDownload && heldBy === null;", "AI"],
  ["so can the box", STUDIO, "readOnly={!editable || replacing || (locked && !typed)}", "readOnly={!editable || locked || heldBy !== null}", "box.*AI"],
  ["so can a number", PANEL, "(canEdit || typed !== null)", "canEdit", "^data"],
  ["a number not saved is kept by the studio", PANEL, [["canEdit, typed, onTyped, onSaved }: {\n  deckId: string; k", "canEdit, typed: held, onTyped: hold, onSaved }: {\n  deckId: string; k"], ["  const draft = typed?.text", "  void held; void hold;\n  const [typed, onTyped] = useState<TypedNumber | null>(null);\n  const draft = typed?.text"], ['"use client";', '"use client";\nimport { useState } from "react";']], null, "^data"],
  ["an edit goes where its line is", CARRY, "export function carry(", OLD + "function byLines(", NEW],
  ["a line stands once in both", CARRY, " || !known) return null;", ") return null;", "repeated line"],
  ["a line stands once in the older text", CARRY, "[b, n].every(", "[n].every(", "repeated line"],
  ["a line stands once in the newer text", CARRY, "[b, n].every(", "[b].every(", "repeated line"],
  ["a --- is no line that stands twice", CARRY, 'line === "---" || ', "", null],
  ["the line above is as it was", CARRY, "at = onlyPlace(run, n);", "at = onlyPlace(run.slice(2), n) - 2;", null],
  ["the line below is as it was", CARRY, "at = onlyPlace(run, n);", "at = onlyPlace(run.slice(0, -2), n);", null],
  ["a slide nobody touched takes the edit where it was made", CARRY, "  if (before === now) return text;\n", "", null],
  ["a slide nobody touched is known wherever it is", MERGE, "if (onlyPlace([was[at]], was) >= 0) {", "if (false) {", null],
  ["a slide there is twice is not known by what it says", MERGE, "if (onlyPlace([was[at]], was) >= 0) {", "if (true) {", null],
  ["a changed slide is known by the two beside it", MERGE, "return sure ? i : null;", "return at;", null],
  ["an edit of two slides goes into both", MERGE, "changed.length === 1 ? changed[0]", "changed.length ? changed[0]", null],
  ["a slide that is not known: the lines are looked for in the whole text", MERGE, "to === null ? carry(before, after, now)", "to === null ? null", null],
  ["the whole is asked about when the slide is not known", MERGE, 'assembleMarkdown(saved, [was], slide, 1) : "";', "assembleMarkdown(saved, [was], slide, 1) : saved;", null],
  ["no edit changes nothing", MERGE, "  if (before === after) return { merged: now };\n", "", null],
  ["words typed while the answer is on its way go over what was chosen only where they belong", DRAFT, "const edited = editOver(mine, typed, r.merged);", 'const put = mergeDrafts(mine, typed, r.merged, "mine"), edited: ReturnType<typeof editOver> = "merged" in put ? put : { merged: typed };', "answer is on its way"],
  ["and the person is asked again where they do not", DRAFT, 'if ("mine" in edited) apart.current.push(edited);\n      const shown', "const shown", "answer is on its way"],
  ["nobody is asked about what only they did", DRAFT, "const alone = own.current.includes(over);", "const alone = false;", "undo"],
  ["somebody else's words end that", DRAFT, "if (text !== now.current.text) own.current = [text];", "isOwn(text);", null],
  ["the person is asked about what both changed", DRAFT, "edited.mine !== now.current.text) apart.current.push(edited);", "edited.mine !== now.current.text) {}", NEW],
  ["the server takes no save over the parting", DRAFT, ', mark: "" }', " }", NEW],
  ["a second question keeps the first one's answer to come", DRAFT, "asked.current?.theirs ?? server.current", "server.current", NEW],
  ["what the box composed is put over what it began with", STUDIO, "composing: typed.composing }, box.value)", "composing: { ...typed.composing, over: markdown } }, box.value)", "^box, composing|box emptied|repeated line"],
  ["the page follows the answer to the question", STUDIO, "if (instead) setReveal(instead); ", "", NEW],
  ["a number of no slide does not count", STUDIO, "&& reportSlides(text).some((slide) => slideValueKeys(slide, data).some(({ key }) => typedNumbers[key]))", "", NEW],
  ["a page that goes says that nothing is composed", PAGE, "    edit?.busy(null);\n", "", NEW],
];
/** Only the pieces of the two pure files, and only the quick tests. */
const QUICK = !!process.env.QUICK;
const TESTS = (QUICK ? ["slides/merge-draft", "slides/text-box"] : ["typing-in-preview", "deck-editing", "studio-undo", "slides/merge-draft", "slides/text-box", "inline-edit"]).map((n) => `${L}${n}.test.ts`);
const run = (cmd, args, env = {}) => spawnSync(cmd, args, { encoding: "utf8", env: { ...process.env, TSX_TSCONFIG_PATH: "apps/web/tsconfig.json", ...env }, maxBuffer: 1 << 26 });

let wrong = 0;
for (const [i, [name, file, from, to, cases, engine = "chromium"]] of PIECES.entries()) {
  if (i % of !== part || (QUICK && file && ![CARRY, MERGE].includes(file))) continue;
  const only = QUICK ? null : cases;
  const was = file && readFileSync(file, "utf8");
  if (file) {
    let text = was;
    for (const [a, b] of Array.isArray(from) ? from : [[from, to]]) { if (text.split(a).length !== 2) throw new Error(`${name}: not once in ${file}: ${a}`); text = text.replace(a, () => b); }
    writeFileSync(file, text);
  }
  const tests = run("node", ["--no-wasm-code-gc", "--import", "tsx", "--test", "--test-reporter=tap", ...TESTS]);
  const red = [...tests.stdout.matchAll(/^not ok \d+ - (.*)$/gm)].map((m) => m[1]);
  if (only) execFileSync("node", ["scripts/lost-words-walk/build.mjs", "/tmp/taken-out"], { stdio: "inherit" });
  const walk = !only ? { stdout: "", stderr: "" } : run("node", ["--import", "tsx", "scripts/lost-words-walk/walk.mts", engine, "desktop", "/tmp/taken-out"], { ONLY: only, RUNS: process.env.RUNS ?? "6", HUMAN: "0" });
  if (file) writeFileSync(file, was);
  const fails = walk.stdout.split("\n").filter((l) => l.startsWith("FAIL"));
  const failed = red.length > 0 || fails.length > 0, ok = failed === !!file;
  if (!ok) wrong++;
  console.log(`${ok ? "as it should" : "WRONG"} | without: ${name} | tests red: ${red.length} | walk red: ${fails.length}`);
  for (const r of red.slice(0, 6)) console.log(`     test: ${r}`);
  for (const f of fails.slice(0, 6)) console.log(`     ${f}`);
  if (!ok) console.log(walk.stdout.slice(-3000), walk.stderr.slice(-1500), tests.stdout.slice(-1500));
}
process.exit(wrong ? 1 : 0);
