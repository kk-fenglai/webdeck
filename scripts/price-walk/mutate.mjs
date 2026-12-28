// Temporary: takes each part out, one at a time, and expects its tests to go red. mutate.mjs <shard> <of>; shard "old" runs the new tests on the code of main.
import { execSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
const W = "apps/web/", L = W + "lib/", MAIN = L + "price-before-sending.test.ts", CHARGE = L + "charging.test.ts", ERR = L + "i18n/errors.test.ts", IMG = L + "pages/images.test.ts", TURN = L + "pages/run-page-turn.test.ts";
const C = L + "charging.ts", HOME = W + "components/home/composer.tsx", PS = W + "components/page-studio.tsx", SS = W + "components/slides-studio.tsx", NOTE = W + "components/money-note.tsx";
const PAGES = W + "app/(admin)/pages/actions.ts", SLIDES = W + "app/(admin)/slides/actions.ts", BAL = W + "app/(admin)/settings/balance/";
const LOW = "  const low = input.aiWrites ? await whyNotStart(m.user.id, false) : null;\n  if (low) return { error: low };\n", REFRESH = "        if (failure.code === \"balance.low\") router.refresh(); // the balance shown is from before\n";
/** number in the plan, what is taken out, file, what is there, what is put instead, the tests that must fail */
const PARTS = [
  [1, "the line on the home page", HOME, "{money && <div className=\"mt-2\"><MoneyNote money={money} /></div>}", "", [MAIN]],
  [1, "the line in the page studio", PS, "    <MoneyNote money={props.money} />\n", "", [MAIN]],
  [1, "the line in the slides studio", SS, "    <MoneyNote money={props.money} />\n", "", [MAIN]],
  [1, "the price of each plan", C, "* MARKUP[plan]) / ONE.at", "* MARKUP.free) / ONE.at", [MAIN, CHARGE]],
  [1, "the price follows the markup", C, "(micros * MARKUP[plan]) / ONE.at", "plan === \"free\" ? micros : micros * 0.8", [CHARGE]],
  [1, "a viewer is shown no money (page)", W + "app/(studio)/pages/[id]/page.tsx", "money={canEdit ? await moneyOf(m.user.id, lock.state === \"mine\") : null}", "money={await moneyOf(m.user.id, lock.state === \"mine\")}", [MAIN]],
  [1, "a viewer is shown no money (slides)", W + "app/(studio)/slides/[id]/page.tsx", "money={canEdit ? await moneyOf(m.user.id, lock.state === \"mine\") : null}", "money={await moneyOf(m.user.id, lock.state === \"mine\")}", [MAIN]],
  [1, "the reader's own balance, not the owner's", W + "app/(studio)/pages/[id]/page.tsx", "moneyOf(m.user.id, lock", "moneyOf(deck.ownerId, lock", [MAIN]],
  [1, "the page under way counts once", W + "app/(studio)/pages/[id]/page.tsx", "lock.state === \"mine\"", "false", [MAIN]],
  [2, "the reason after a reload (page)", PS, "turnError ?? props.money?.short ?? null", "turnError", [MAIN]],
  [2, "the reason after a reload (slides)", SS, "turnError ?? props.money?.short ?? null", "turnError", [MAIN]],
  [2, "the balance is read again after a refusal (page)", PS, REFRESH, "", [MAIN]],
  [2, "the balance is read again after a refusal (slides)", SS, REFRESH, "", [MAIN]],
  [2, "not said in the conversation as well", W + "components/report-chat.tsx", " && turnError.code !== \"balance.low\"", "", [MAIN]],
  [3, "the links", W + "components/said.tsx", "(href ? ", "(false && href ? ", [MAIN]],
  [3, "a new tab", W + "components/said.tsx", " target=\"_blank\"", "", [MAIN]],
  [3, "links before parameters", L + "i18n/errors.ts", "ERRORS[code][lang].split(LINK)", "filled(ERRORS[code][lang]).split(LINK)", [ERR]],
  [4, "no empty page project", PAGES, LOW, "", [MAIN]],
  [4, "no empty slides project", SLIDES, LOW, "", [MAIN]],
  [4, "writing by hand is not stopped", SLIDES, "input.aiWrites ? await whyNotStart(m.user.id, false) : null", "await whyNotStart(m.user.id, false)", [MAIN]],
  [4, "the home page says that the AI writes", HOME, "title, theme, aiWrites: true", "title, theme", [MAIN]],
  [4, "the home page reads the balance again", HOME, "      if (r.error.code === \"balance.low\") router.refresh(); // the balance shown is from before\n", "", [MAIN]],
  [4, "said once", HOME, "!(error.code === \"balance.low\" && money?.short) && ", "", [MAIN]],
  [5, "no usage at all is logged", C, "usage !== undefined && usage?.cost_micros", "usage && usage.cost_micros", [CHARGE, TURN]],
  [5, "a failed call is not", L + "ai/client.ts", "usage ?? null : undefined)", "usage ?? null : null)", [CHARGE]],
  [5, "a refusal for the balance is not", L + "pages/run-page-turn.ts", "Date.now(), undefined, low", "Date.now(), null, low", [CHARGE]],
  [5, "a picture without usage", L + "pages/images.ts", "used.push(usage ?? null);", "if (usage) used.push(usage);", [IMG]],
  [5, "nothing is logged with charging off", C, " && billing()) logFailure", ") logFailure", [CHARGE]],
  [6, "no balance page", BAL + "page.tsx", [["  if (!billing()) notFound();\n", ""], ["  if (!money) notFound();\n", "  if (!money) return null;\n"]], null, [MAIN]],
  [6, "its form", BAL + "actions.ts", "  if (!billing()) notFound();\n", "", [MAIN]],
  [6, "nothing with charging off", C, "Promise<Money | null> {\n  if (!billing()) return null;\n", "Promise<Money | null> {\n", [MAIN, CHARGE]],
  [7, "a dollar exactly is not little", C, "low: left < LOW_BALANCE", "low: left <= LOW_BALANCE", [MAIN]],
  [7, "little stands out", NOTE, "low ? \"font-semibold text-text\" : \"\"", "\"\"", [MAIN]],
  [7, "the list of versions", W + "components/slides-menus.tsx", "{paid && restore && ", "{false && ", [MAIN]],
  [7, "the offer to go back", SS, "${props.money ? `${lang === \"zh\" ? \"\" : \" \"}${t(\"回退不退钱。\")}` : \"\"}", "", [MAIN]],
  [7, "translating, with charging off", W + "app/(studio)/slides/[id]/translations-panel.tsx", "{billing() && <span className=\"basis", "{true && <span className=\"basis", [MAIN]],
  [7, "translating", W + "app/(studio)/slides/[id]/translations-panel.tsx", "{billing() && <span className=\"basis", "{false && <span className=\"basis", [MAIN]],
];
const run = (files) => {
  const { stdout, status } = spawnSync("node", ["--no-wasm-code-gc", "--import", "tsx", "--test", "--test-reporter=spec", ...files], { encoding: "utf8", timeout: 240_000, env: { ...process.env, TSX_TSCONFIG_PATH: "apps/web/tsconfig.json" } });
  const lines = (stdout ?? "").split("\n"), end = lines.findIndex((l) => /failing tests/.test(l));
  return { status, red: [...new Set(lines.slice(0, end < 0 ? undefined : end).filter((l) => /^\s*✖/.test(l)).map((l) => l.trim()))], green: lines.filter((l) => /^\s*✔/.test(l)).length };
};
let missed = 0;
if (process.argv[2] === "old") {
  const changed = execSync("git -c core.quotepath=off diff --name-only --diff-filter=M origin/main HEAD -- apps/web").toString().trim().split("\n").filter((f) => !/\.test\.ts$|test-studio/.test(f));
  spawnSync("git", ["checkout", "-q", "origin/main", "--", ...changed], { stdio: "inherit" });
  for (const f of [MAIN, CHARGE, ERR, IMG, TURN]) { const r = run([f]); console.log(`\nOLD CODE ${f}: ${r.red.length} red, ${r.green} green\n  ${r.red.join("\n  ")}`); if (!r.red.length) missed++; }
  process.exit(missed ? 1 : 0);
}
const [shard, of] = process.argv.slice(2).map(Number);
for (const [i, [point, name, file, from, to, tests]] of PARTS.entries()) {
  if (i % of !== shard) continue;
  const was = readFileSync(file, "utf8");
  const now = (Array.isArray(from) ? from : [[from, to]]).reduce((s, [a, b]) => { const next = s.replace(a, () => b); if (next === s) throw new Error(`${name}: nothing to take out`); return next; }, was);
  writeFileSync(file, now);
  const results = tests.map((t) => [t, run([t])]);
  writeFileSync(file, was);
  const caught = results.every(([, r]) => r.red.length > 0 && r.green > 0);
  if (!caught) missed++;
  console.log(`\n${caught ? "CAUGHT" : "MISSED"} ${point} without: ${name}\n${results.map(([t, r]) => `  ${t.split("/").at(-1)}: ${r.red.length} red, ${r.green} green\n    ${r.red.slice(0, 4).join("\n    ")}`).join("\n")}`);
}
process.exit(missed ? 1 : 0);
