import { execFile, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = process.cwd();
const script = join(root, "scripts/ci-tests.mjs");
const good = readFileSync(script, "utf8");
/** Runs the tests of the script in a copy of the few files they need, with `text` as the script. */
const suite = (text) => new Promise((done) => {
  const dir = mkdtempSync(join(tmpdir(), "copy-"));
  mkdirSync(join(dir, "apps/web/lib"), { recursive: true });
  for (const f of ["package.json", "apps/web/package.json", "apps/web/tsconfig.json", "apps/web/lib/ci-tests.test.ts"]) cpSync(join(root, f), join(dir, f));
  mkdirSync(join(dir, "scripts"));
  writeFileSync(join(dir, "scripts/ci-tests.mjs"), text);
  symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
  execFile("sh", ["-c", "TSX_TSCONFIG_PATH=apps/web/tsconfig.json node --import tsx --test apps/web/lib/ci-tests.test.ts"], { cwd: dir, encoding: "utf8" }, (error, stdout) => {
    const count = (what) => Number(stdout.match(new RegExp(`^ℹ ${what} (\\d+)`, "m"))?.[1]);
    done({ status: error ? 1 : 0, stdout, tests: count("tests"), failed: count("fail") });
  });
});
const quoted = (text) => text.replace(/^/gm, "  | ");
const results = [];
const expect = (name, ok) => { results.push(ok); console.log(`${ok ? "AS EXPECTED" : "WRONG"}: ${name}`); };

const started = Date.now();
const plain = await suite(good);
console.log(quoted(plain.stdout));
expect(`the script as it is: its ${plain.tests} tests pass (${Date.now() - started} ms)`, plain.status === 0 && plain.tests === 17);

const MISTAKES = [
  ["any crash counts", "/^# Check failed: jit_page\\.has_value\\(\\)\\.$/", "/./"],
  ["no signal needed", "f.details.error?.signal && ", ""],
  ["the text may come from another file", "saidCrash.has(f.file)", "saidCrash.size > 0"],
  ["other failures do not matter", "if (!onlyCrashes)", "if (false)"],
  ["any number of files", "MAX_CRASHED_FILES = 2", "MAX_CRASHED_FILES = 99"],
  ["a file that fails again is let through", "if (code !== 0) failed = 1;", ""],
  ["the second half is not looked at", "const { rerun, refused } = decide(halves);", "const { rerun, refused } = decide([halves[0]]);"],
  ["another command than npm test", "--import tsx --test\";", "--import tsx --test --test-force-exit\";"],
];
const tryMistake = async ([name, from, to]) => {
  if (!good.includes(from)) return expect(`${name}: the text to change is there`, false);
  const { stdout, tests, failed } = await suite(good.replace(from, to));
  expect(`mistake "${name}": ${failed} of ${tests} tests fail`, failed > 0 && tests === plain.tests);
  console.log(quoted([...new Set(stdout.split("\n").filter((l) => /^\s*✖ (?!failing)/.test(l)).map((l) => l.replace(/ \([\d.]+ms\)/, "").trim()))].join("\n")));
};
const waiting = [...MISTAKES];
await Promise.all([0, 1].map(async () => { while (waiting.length) await tryMistake(waiting.shift()); }));

const TEXT = '"\\n#\\n# Fatal error in , line 0\\n# Check failed: jit_page.has_value().\\n#\\n"';
const PROJECTS = [
  { name: "a real out of memory", flags: "--max-old-space-size=60", body: "const kept = []; for (;;) kept.push(new Array(1000).fill(Math.random()));", code: 1, runs: 1 },
  { name: "V8's own abort, with the text", flags: "--allow-natives-syntax", body: `writeSync(2, ${TEXT}); %AbortJS("stop");`, code: 0, runs: 2 },
];
for (const { name, flags, body, code, runs } of PROJECTS) {
  const dir = mkdtempSync(join(tmpdir(), "proof-"));
  symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
  mkdirSync(join(dir, "apps/web"), { recursive: true });
  writeFileSync(join(dir, "apps/web/tsconfig.json"), "{}");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module", scripts: { test: `node ${flags} --test "*.test.mjs"` } }));
  // eval: the second run has no flags, and %AbortJS would not parse there.
  writeFileSync(join(dir, "crash.test.mjs"), `import { appendFileSync, readFileSync, writeSync } from "node:fs"; import { test } from "node:test";
    appendFileSync("runs", "x"); if (readFileSync("runs", "utf8").length === 1) eval(${JSON.stringify(body)}); test("works", () => {});`);
  writeFileSync(join(dir, "other.test.mjs"), 'import { test } from "node:test"; test("works", () => {});');
  const ran = spawnSync(process.execPath, [script], { cwd: dir, encoding: "utf8" });
  const count = readFileSync(join(dir, "runs"), "utf8").length;
  expect(`${name}: exit ${ran.status}, wanted ${code}; the file ran ${count} times, wanted ${runs}`, ran.status === code && count === runs);
  console.log(quoted(ran.stdout + ran.stderr));
}
console.log(`${results.length} checks of ${1 + MISTAKES.length + PROJECTS.length}, ${results.filter(Boolean).length} as expected`);
process.exitCode = results.every(Boolean) && results.length === 1 + MISTAKES.length + PROJECTS.length ? 0 : 1;
