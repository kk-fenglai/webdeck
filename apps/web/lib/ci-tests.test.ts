import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { decide, reporter, TEST_COMMAND } from "../../../scripts/ci-tests.mjs";

const repo = fileURLToPath(new URL("../../../", import.meta.url));

type Event = { type: string; data: Record<string, unknown> };
const stderr = (file: string, message: string): Event => ({ type: "test:stderr", data: { file, message: `${message}\n` } });
const fail = (file: string, name: string, error: object): Event => ({ type: "test:fail", data: { name, file: resolve(file), nesting: 0, details: { error } } });
const died = (file: string, says: string, error: object = { failureType: "testCodeFailure", exitCode: null, signal: "SIGTRAP" }) => [stderr(file, "#"), stderr(file, says), fail(file, file, error)];

const NODE_BUG = "# Check failed: jit_page.has_value().";
const crash = (file: string) => died(file, NODE_BUG);
const assertion = fail("c.test.ts", "adds up", { failureType: "testCodeFailure" });
const timeout = fail("c.test.ts", "answers", { failureType: "testTimeoutFailure" });
const passed: Event = { type: "test:pass", data: { name: "works", file: resolve("c.test.ts"), nesting: 0, details: {} } };

async function half(events: Event[]) {
  let text = "";
  for await (const part of reporter(events)) text += part;
  return { code: events.some((e) => e.type === "test:fail") ? 1 : 0, report: JSON.parse(text) };
}

const cases: { name: string; halves: [Event[], Event[]]; rerun: string[]; refused?: RegExp }[] = [
  { name: "no failure", halves: [[passed], [passed]], rerun: [] },
  { name: "only the crash", halves: [[passed, ...crash("a.test.ts")], [passed]], rerun: ["a.test.ts"] },
  { name: "the crash in each half", halves: [crash("a.test.ts"), crash("b.test.ts")], rerun: ["a.test.ts", "b.test.ts"] },
  { name: "the crash in three files", halves: [[...crash("a.test.ts"), ...crash("b.test.ts")], crash("d.test.ts")], rerun: [], refused: /3 files crashed/ },
  { name: "only a failed assertion", halves: [[assertion], [passed]], rerun: [] },
  { name: "the crash and a failed assertion in one half", halves: [[...crash("a.test.ts"), assertion], [passed]], rerun: [], refused: /something else failed/ },
  { name: "the crash in one half, a failed assertion in the other", halves: [crash("a.test.ts"), [assertion]], rerun: [], refused: /something else failed/ },
  { name: "the crash and a timeout", halves: [crash("a.test.ts"), [timeout]], rerun: [], refused: /something else failed/ },
  { name: "out of memory", halves: [died("a.test.ts", "FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory"), [passed]], rerun: [] },
  { name: "another failed check inside V8", halves: [died("a.test.ts", "# Check failed: other.has_value()."), [passed]], rerun: [] },
  { name: "the crash text in a file that ended by itself", halves: [died("a.test.ts", NODE_BUG, { failureType: "testCodeFailure", exitCode: 1, signal: null }), [passed]], rerun: [] },
  { name: "the crash text from one file, another file killed", halves: [[stderr("a.test.ts", NODE_BUG), ...died("b.test.ts", "Killed")], [passed]], rerun: [] },
];
for (const { name, halves, rerun, refused } of cases) {
  test(`CI after ${name}: ${rerun.length ? `runs ${rerun.join(" and ")} again` : "runs nothing again"}`, async () => {
    const decision = decide(await Promise.all(halves.map(half)));
    assert.deepEqual(decision.rerun, rerun);
    if (refused) assert.match(decision.refused ?? "", refused);
    else assert.equal(decision.refused, null);
  });
}

test("CI runs nothing again when a half ended without a report", async () => {
  assert.deepEqual(decide([await half(crash("a.test.ts")), { code: 1, report: null }]).rerun, []);
});

test("CI runs a file again with the command npm test uses", () => {
  const script: string = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")).scripts.test;
  assert.ok(script.startsWith(`${TEST_COMMAND} "`), "package.json's test script changed: change TEST_COMMAND in scripts/ci-tests.mjs too");
  assert.match(script.slice(TEST_COMMAND.length), /^( "[^"]+")+$/);
  assert.ok(readFileSync(join(repo, "AGENTS.md"), "utf8").includes(`\`${script}\``), "AGENTS.md names another command than package.json's test script");
});

const FLAG = "--no-wasm-code-gc";
test("the process of a test file has the flag against Node's WebAssembly crash", () => {
  assert.ok(process.execArgv.includes(FLAG), `run the tests with the command in AGENTS.md: ${process.execArgv.join(" ")}`);
});

/** Runs the script in a small project with these files. A file can add to "runs" to say that it ran. */
async function runIn(files: Record<string, string>, script = `${TEST_COMMAND} "*.test.mjs"`) {
  const dir = mkdtempSync(join(tmpdir(), "ci-tests-test-"));
  try {
    symlinkSync(join(repo, "node_modules"), join(dir, "node_modules"));
    mkdirSync(join(dir, "apps/web"), { recursive: true });
    writeFileSync(join(dir, "apps/web/tsconfig.json"), "{}");
    writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module", scripts: { test: script } }));
    writeFileSync(join(dir, "runs"), "");
    for (const [name, code] of Object.entries(files)) writeFileSync(join(dir, name), code);
    // Without the settings of the run this test is part of, which would reach the runs inside.
    const env = { ...process.env };
    delete env.NODE_OPTIONS;
    delete env.NODE_TEST_CONTEXT;
    const child = spawn(process.execPath, [join(repo, "scripts/ci-tests.mjs")], { cwd: dir, env });
    let output = "";
    child.stdout.on("data", (data) => (output += data));
    child.stderr.on("data", (data) => (output += data));
    const code = await new Promise((done) => child.on("close", done));
    return { code, output, runs: readFileSync(join(dir, "runs"), "utf8").length };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** One file that dies the way Node does, `crashes` times, and one ordinary file. */
const runProject = (crashes: number, sum: number) => runIn({
  // The pause stands for the stack trace Node prints before it dies: the runner reads the text in that time.
  "crash.test.mjs": `
    import { appendFileSync, readFileSync, writeSync } from "node:fs";
    import { test } from "node:test";
    appendFileSync("runs", "x");
    if (readFileSync("runs", "utf8").length <= ${crashes}) {
      writeSync(2, "\\n\\n#\\n# Fatal error in , line 0\\n${NODE_BUG}\\n#\\n");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
      process.abort();
    }
    test("works", () => { if (!process.execArgv.includes("${FLAG}")) throw new Error("no flag"); });
  `,
  "other.test.mjs": `
    import assert from "node:assert/strict";
    import { test } from "node:test";
    test("adds up", () => assert.equal(1 + 1, ${sum}));
  `,
});

// `npm` and `sh` start differently on Windows, and CI does not run there.
describe("CI, from npm test to the result", { concurrency: true, skip: process.platform === "win32" }, () => {
  test("a file that crashed once and then passes: green, with a warning that names it", async () => {
    const { code, output, runs } = await runProject(1, 2);
    assert.equal(code, 0, output);
    assert.equal(runs, 2);
    assert.match(output, /^::warning file=crash\.test\.mjs,/m);
    assert.ok(output.includes(NODE_BUG), "the first crash stays in the log");
  });
  test("a file that crashes again: red, and not run a third time", async () => {
    const { code, output, runs } = await runProject(9, 2);
    assert.equal(code, 1, output);
    assert.equal(runs, 2);
    assert.match(output, /^::error file=crash\.test\.mjs,/m);
  });
  test("a crash and a failed assertion in the other half: red, and nothing is run again", async () => {
    const { code, output, runs } = await runProject(1, 3);
    assert.equal(code, 1, output);
    assert.equal(runs, 1);
    assert.match(output, /^::error title=/m);
  });

  const WORKS = `import { test } from "node:test"; test("works", () => { if (!process.execArgv.includes("${FLAG}")) throw new Error("no flag"); });`;
  const SKIPPED = 'import { test } from "node:test"; test.skip("works", () => {});';
  for (const [name, files, script] of [
    ["no half ran a test", { "a.test.mjs": "", "b.test.mjs": SKIPPED }],
    ["one half ran no test", { "a.test.mjs": "", "b.test.mjs": WORKS }],
    ["npm test ended well without starting the tests", { "a.test.mjs": WORKS, "b.test.mjs": WORKS }, "true"],
  ] as [string, Record<string, string>, string?][]) test(`${name}: red`, async () => {
    const { code, output } = await runIn(files, script);
    assert.equal(code, 1, output);
    assert.match(output, /^::error title=No test ran::/m);
  });
  test("a test ran in each half: green", async () => {
    const { code, output } = await runIn({ "a.test.mjs": WORKS, "b.test.mjs": WORKS });
    assert.equal(code, 0, output);
  });
});
