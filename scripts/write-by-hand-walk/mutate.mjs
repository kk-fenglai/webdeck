// Temporary: takes out each part of the change, one at a time, and says which tests turn red.   mutate.mjs <part> <of>   |   mutate.mjs old
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const W = "write-by-hand", E = "slides/empty-box", P = "slides/plain-text", H = "home-down", U = "undo-rule";
const STUDIO = "apps/web/components/slides-studio.tsx", BOX = "apps/web/lib/slides/text-box.ts", PLAIN = "apps/web/lib/slides/plain-text.ts", EDIT = "apps/web/lib/inline-edit.ts", N = "number-text", I = "inline-edit", T = "typing-in-preview", CANVAS = "apps/web/components/studio/canvas-state.tsx";
const ACTIONS = "apps/web/app/(admin)/slides/actions.ts", HOME = "apps/web/components/home/composer.tsx", SHELL = "apps/web/components/studio/studio-shell.tsx", DICT = "apps/web/lib/i18n/dict/slides.ts", RULES = "apps/web/lint-rules.config.mjs";
const OUT = [
  ["the box refuses text while there is no slide", STUDIO, "    const was = boxText(typed, slides, target);\n    // from the browser", "    if (target >= slides.length) return;\n    const was = boxText(typed, slides, target);\n    // from the browser", W],
  ["undo keys only with slides", STUDIO, "useUndoKeys(move, undoable)", "useUndoKeys(move, undoable && slides.length > 0)", W],
  ["undo buttons only with slides", STUDIO, "const undoButtons = undoable ?", "const undoButtons = undoable && slides.length > 0 ?", W],
  ["undo buttons on slides never written", STUDIO, "&& (slides.length > 0 || draft.none(\"undo\") === null || draft.none(\"redo\") === null)", "", W],
  ["no escaping of a paste", STUDIO, "onPaste={pasteInBox} ", "", W],
  ["no grey words in the box", STUDIO, "placeholder={slides.length ? undefined : t(\"在这里写，或粘贴写好的文字。\")}", "", W],
  ["grey words also beside text", STUDIO, "placeholder={slides.length ? undefined : t(", "placeholder={t(", W],
  ["put into the box without the caret in it", STUDIO, "    el.focus();\n    showCaret(el, caret);", "    showCaret(el, caret);", W],
  ["the words for a new slide do nothing", STUDIO, " onClick={addSlide}", "", W],
  ["pressing them takes the caret away", STUDIO, " onMouseDown={(e) => e.preventDefault()} onClick={addSlide}", " onClick={addSlide}", W],
  ["a new slide always at the end", STUDIO, "document.activeElement === el ? el.selectionStart : null", "null", W],
  ["a new slide where the caret was once", STUDIO, "document.activeElement === el ? el.selectionStart : null", "el.selectionStart", W],
  ["a box for who may only look", STUDIO, "const canBegin = editable && (", "const canBegin = (", W],
  ["a box while the AI writes", STUDIO, "const canBegin = editable && (!locked || typed !== null)", "const canBegin = editable", W],
  ["a begun word goes when an AI turn starts", STUDIO, "(!locked || typed !== null)", "!locked", W],
  ["the caret is not in the box", STUDIO, "    textBox.current?.focus();\n  };\n  /** The box shows", "  };\n  /** The box shows", W],
  ["the panels stay closed on a phone", STUDIO, "setPanel(\"text\"); openTools();", "setPanel(\"text\");", W],
  ["another panel stays open", STUDIO, "setPanel(\"text\"); openTools();", "openTools();", W],
  ["the shell gives no way to open the panels", SHELL, "canvas(() => setDrawer(\"tools\"))", "canvas(() => {})", W],
  ["no way to write from the empty preview", STUDIO, "onWrite={canBegin ? () => writeByHand(openTools) : undefined}", "", W],
  ["a way to write without a box", STUDIO, "onWrite={canBegin ? () => writeByHand(openTools) : undefined}", "onWrite={() => writeByHand(openTools)}", W],
  ["no way to write after the AI failed", CANVAS, "{onWrite && <p className=\"mt-3\">{withWrite(t(\"也可以{button}。\"))}</p>}", "", W],
  ["home says nothing of writing", HOME, "<WithButton sentence={t(\"你也可以{button}。\")} button={<NewProjectButton className=\"link\">{t(\"新建工程自己写\")}</NewProjectButton>} />", "", H],
  ["two English sentences without a space", HOME, "{lang === \"zh\" ? \"\" : \" \"}", "", H],
  ["the rule does not know the new way in", RULES, "[\"editSlide\", \"composed\", \"putInBox\"]", "[\"editSlide\", \"composed\"]", U],
  ["the server takes no empty text", ACTIONS, "const invalidText = (markdown: string) => markdown", "const invalidText = (markdown: string) => !markdown.trim() || markdown", W],
  ["nothing becomes a version of the colleague", ACTIONS, "if (fresh.markdown.trim()) await", "await", W],
  ["nothing becomes a version of this person", ACTIONS, "    if (!markdown.trim()) return null;\n", "", W],
  ["no box stands for no slides", BOX, "(typed.pages.length ? target >= typed.index && target < typed.index + typed.pages.length : !slides.length)", "target >= typed.index && target < typed.index + typed.pages.length", E],
  ["no slides give no empty box", BOX, "slides.length ? { index: target, text: slides[target], pages: [slides[target]] } : { index: 0, text: \"\", pages: [] }", "{ index: target, text: slides[target], pages: [slides[target]] }", E],
  ["the first words go into a slide that is not there", BOX, "pages.length ? index : null, pages.length", "index, pages.length", E],
  ["the slide before the first is selected", BOX, "Math.max(Math.min(begun, typed.pages.length), 1)", "Math.min(Math.max(begun, 1), typed.pages.length)", W],
  ["a slide with text before the caret is blank", BOX, "beginsSlide(text, caret) && /^", "/^", E],
  ["a slide with text behind the caret is blank", BOX, "beginsSlide(text, caret) && /^\\s*(?:$|---[ \\t]*(?:\\n|$))/.test(text.slice(caret))", "beginsSlide(text, caret)", E],
  ["the caret at the beginning parts nothing from it", BOX, "caret === null || beginsSlide(text, caret) ?", "caret === null ?", E],
  ["room is made again and again", BOX, "  if (onBlankSlide(text, at)) return { text, caret: at };\n", "", E],
  ["a paste into a closed box", STUDIO, "el.readOnly || typed", "typed", W],
  ["a paste while composing", STUDIO, "typed?.composing !== undefined || ", "", W],
  ["a paste over a selection only adds", STUDIO, "el.selectionStart, el.selectionEnd, text)", "el.selectionStart, el.selectionStart, text)", W],
  ["the caret does not go behind the paste", STUDIO, "    putInBox(el, next);", "    putInBox(el, { ...next, caret: 0 });", W],
  ["Markdown is escaped too", PLAIN, "  if (text.startsWith(\"# \")) return null;\n", "", P],
  ["a heading anywhere means Markdown", PLAIN, "text.startsWith(\"# \")", "/^# /m.test(text)", P],
  ["it goes into a block of code like elsewhere", PLAIN, "...after.slice(1)])[before.length - 1]) return null;", "...after.slice(1)])[before.length - 1] && false) return null;", P],
  ["text goes in as it is", PLAIN, "if (same(bare)) return bare;", "return bare;", P],
  ["no sign is left out again", PLAIN, "if (fits(without)) {", "if (false) {", P],
  ["every sign is left out again", PLAIN, "if (fits(without)) {", "if (true) {", P],
  ["<!-- is looked at line by line only", PLAIN, "const same = (put: string) => unmarked(put) === put && ", "const same = (put: string) => ", P],
  ["every sign is tried, however many", PLAIN, "  if ((least.match(/\\\\|&#/g)?.length ?? 0) > MAX_TRIED) return least;\n", "", P],
  ["the names a browser knows are not looked at", PLAIN, ".replace(/&(?!(?:amp|lt|gt|quot);)(?=[A-Za-z]\\w*;)/g, \"\\u0003\")", "", P],
  ["--- parts no slides", PLAIN, "return first && final && line === \"---\" ? line : ", "return ", P],
  ["lines run together", PLAIN, "lead + puts.join(\"\\n\\n\")", "lead + puts.join(\"\\n\")", P],
  ["a sign nobody sees makes a paragraph", PLAIN, ".replaceAll(NOTHING, \"\").split(\"\\n\")", ".split(\"\\n\")", P],
  ["--- before the first slide stays", PLAIN, "  while (puts.length > 1 && puts[0] === \"---\" && !before.join(\"\").trim()) puts.shift();\n", "", P],
  ["what stands on the left is not looked at", PLAIN, "page(left + put + right + ends, who)", "page(put + right + ends, who)", P],
  ["what stands on the right is not looked at", PLAIN, "page(left + put + right + ends, who)", "page(left + put + ends, who)", P],
  ["only the readers' page is looked at", PLAIN, ".slice(0, alone ? 1 : 2)", ".slice(0, 1)", P],
  ["marks left open are not closed", PLAIN, "includes(X) ? \"\" : ENDS;", "includes(X) ? \"\" : \"\";", P],
  ["no signs as numbers", PLAIN, "const ways = [bare, usual, every, number, ", "const ways = [bare, usual, every, ", P],
  ["no space behind an address, nothing beside bold", PLAIN, "...[\" \", NOTHING].flatMap", "...[\"\"].flatMap", P],
  ["nothing beside bold", PLAIN, "[\" \", NOTHING].flatMap", "[\" \"].flatMap", P],
  ["no space behind an address", PLAIN, "[\" \", NOTHING].flatMap", "[NOTHING].flatMap", P],
  ["one letter stands for all", PLAIN, "[X, `。${X}。`, ` ${X} `, `。${X}`, `${X}。`]", "[X]", P],
  ["the rest or nothing", PLAIN, "[same, there].find((one) => ways.some(one)) ?? shown", "same", P],
  ["the pasted words may stay unseen", PLAIN, "[same, there].find((one) => ways.some(one)) ?? shown", "[same, there].find((one) => ways.some(one)) ?? there", P],
  ["the words of the rest may change", PLAIN, "[same, there].find(", "[same].find(", P],
  ["named addresses elsewhere are not looked at", PLAIN, "const named = [...before.slice(0, -1), ...after.slice(1)]", "const named = [\"\"]", P],
  ["a table's row is broken", PLAIN, "\"<br>\" : \"\"", "\"\\n\\n\" : \"\"", P],
  ["a cell is a line like others", PLAIN, "[\"td\", \"th\"].some(within)", "false", P],
  ["beside a row like elsewhere", PLAIN, "if (under > 0 && ", "if (false && ", P],
  ["into code and marks with signs", PLAIN, "|| [\"code\", \"pre\", \"spanwd-todo\", \"spanwd-src\"].some(within)", "", P],
  ["into an address of a link with signs", PLAIN, "!words(seen).includes(X) || [\"code\"", "[\"code\"", P],
  ["half a line is a line of its own", PLAIN, "const starts = alone || ", "const starts = true || ", P],
  ["the first of many is always in the line", PLAIN, "|| code || lines.length > 1));", "|| code));", P],
  ["code begins in the line", PLAIN, "const code = /^\\s*(?:```|~~~)/.test(rest);", "const code = false;", P],
  ["what follows runs into the paste", PLAIN, "return whole(before, lead + puts.join(\"\\n\\n\"), after, tail);", "return whole(before, lead + puts.join(\"\\n\\n\"), after);", P],
  ["the paste runs into what is before", PLAIN, "return whole(before, lead + puts", "return whole(before, puts", P],
  ["the caret goes before what follows", PLAIN, "caret: left.length }", "caret: left.length + tail.length }", P],
  ["an item below an empty line is not looked at", PLAIN, " || !before[from].trim() || /^\\s/.test(before[from])", "", P],
  ["<!-- as a number", EDIT, "\"<\\\\!--\"", "\"&lt;!--\"", [P, N]],
  ["<!-- as it is", EDIT, "\n  .replace(/\\\\?<!--/g, \"<\\\\!--\")", "", [P, N]],
  ["any [[ as a number", EDIT, "(?=\\\\?\\[(?:待补充|TODO|To confirm))", "(?=\\\\?\\[)", [P, N]],
  ["any [ as a number", EDIT, "/\\\\?\\[(?=\\\\?\\[(?:待补充|TODO|To confirm))/g", "/\\\\?\\[/g", [P, N]],
  ["[[待补充 as it is", EDIT, "待补充|", "", [P, N]], ["[[TODO as it is", EDIT, "|TODO", "", [P, N]], ["[[To confirm as it is", EDIT, "|To confirm", "", [P, N]],
  ["any {{ as a number", EDIT, "(?=\\{(?:src|v|chart)[:：])", "(?=\\{)", [P, N]],
  ["{{value as a number", EDIT, "(?:src|v|chart)[:：]", "(?:src|v|chart)", [P, N]],
  ["{{src as it is", EDIT, "(?:src|v|chart)", "(?:v|chart)", [P, N]], ["{{v as it is", EDIT, "(?:src|v|chart)", "(?:src|chart)", [P, N]], ["{{chart as it is", EDIT, "(?:src|v|chart)", "(?:src|v)", [P, N]],
  ["typed marks are marks", EDIT, "const out = unmarked(inLink", "const out = ((s) => s)(inLink", [N, T]],
  ["pieces of text are read one by one", EDIT, "child.nodeType === 3 && last?.nodeType === 3", "false", I],
  ["a real mark is written as words", EDIT, "if (source !== null) return source;", "if (source !== null) return unmarked(source);", N],
  ["a real mark is written as words, in the studio", EDIT, "if (source !== null) return source;", "if (source !== null) return unmarked(source);", T],
  ["a copy is not remembered", STUDIO, "onCopy={takeFromBox} ", "", W],
  ["a cut is not remembered", STUDIO, "onCut={takeFromBox} ", "", W],
  ["other line ends are other text", STUDIO, "text.replace(/\\r\\n?/g, \"\\n\") === takenFromBox.current", "text === takenFromBox.current", W],
  ["what was taken gets its signs again", STUDIO, " || text.replace(/\\r\\n?/g, \"\\n\") === takenFromBox.current", "", W],
  ["after a copy every paste is left alone", STUDIO, "=== takenFromBox.current", "&& takenFromBox.current !== \"\"", W],
  ["no English for the empty preview", DICT, "drop files, or {button}.", "drop files.", W],
  ["the button is not called what the sentence says", DICT, "Tap Tools at the top right to say something or add files, or", "Tap the chat icon at the top right to say something or add files, or", W],
  ["what was composed is not said to be made from older slides", STUDIO, "next.over ?? markdown", "markdown", W],
];
const run = (tests) => {
  const all = [];
  for (const test of [tests].flat()) {
    const { stdout } = spawnSync("node", ["--no-wasm-code-gc", "--import", "tsx", "--test", "--test-reporter=tap", `apps/web/lib/${test}.test.ts`], { encoding: "utf8", timeout: 240_000 });
    all.push(...stdout.split("\n").filter((line) => /^(    )*not ok/.test(line)).map((line) => `${test}: ${line.trim().replace(/^not ok \d+ - /, "")}`));
  }
  return all;
};
const [part, of] = process.argv.slice(2);
if (part === "old") {
  // the code before the change, with its new tests
  const BEFORE = process.env.BEFORE, git = (...a) => execFileSync("git", a, { encoding: "utf8" });
  const changed = git("diff", "--name-status", BEFORE, "HEAD", "--", "apps", "packages").trim().split("\n").map((l) => l.split("\t")).filter(([, f]) => !/\.test\.ts$|test-studio\.ts$/.test(f));
  for (const [how, file] of changed) { console.log("before:", how, file); if (how === "A") git("rm", "-q", file); else git("checkout", BEFORE, "--", file); }
  let green = 0;
  for (const test of [W, E, P, H, "slides/text-box", U]) { const red = run(test); console.log(`== ${test} on the code before: ${red.length} red`); red.forEach((r) => console.log("  ", r)); if (!red.length && [W, E, P, H].includes(test)) green++; }
  process.exit(green ? 1 : 0);
}
let left = 0;
const only = process.env.ONLY ? OUT.filter(([name, file, , , tests]) => file === EDIT || tests === P || /remembered|line ends|taken gets|every paste|escaped too|a paste|behind the paste/.test(name)) : OUT;
for (const [name, file, from, to, tests] of only.filter((_, i) => i % +of === +part)) {
  const code = readFileSync(file, "utf8");
  if (code.split(from).length !== 2) { left++; console.log(`FAIL ${name}: found ${code.split(from).length - 1} times`); continue; }
  writeFileSync(file, code.replace(from, () => to));
  const red = run(tests);
  writeFileSync(file, code);
  if (!red.length) left++;
  console.log(`${red.length ? "red " : "FAIL still green"} ${name}${red.length ? `: ${red.length}, ${red[0].slice(0, 160)}` : ""}`);
}
console.log(`TOTAL part ${part}: ${left} not noticed`);
process.exit(left ? 1 : 0);
