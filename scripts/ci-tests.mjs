// `npm test` as check.yml runs it: in two halves side by side, because on the runner's two cores
// node runs one test file at a time. Locally, use `npm test`.
//
// It also gets past a bug in Node 24. Its V8 (13.6) can free WebAssembly code twice while it clears away code that is no
// longer used, and then aborts the process. V8 has the fix (9b8ca54d5a), Node 24 does not:
// https://github.com/nodejs/node/issues/66366
// Only the tests load WebAssembly: PGlite, in apps/web/lib/db/test-db.ts. `npm test` turns that clearing off with
// --no-wasm-code-gc, a flag that NODE_OPTIONS does not take.
//
// "Check failed: jit_page.has_value()" (https://github.com/nodejs/node/issues/67556) comes from the same bookkeeping.
// That it has the same cause is likely, not proven, so the way around it stays: when that crash is all that went wrong in
// both halves, the file it hit is run again, alone and once. Any other failure stays red and nothing is run again.
//
// Delete both once Node 24 has the fix, or once CI runs on Node 26: the flag here, in package.json and in AGENTS.md, and
// the reporter's `crashed`, `decide` and the second run below, with their tests.
import { spawn } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative, resolve } from "node:path";

const ISSUE = "https://github.com/nodejs/node/issues/67556";
const CRASH = /^# Check failed: jit_page\.has_value\(\)\.$/;
const MAX_CRASHED_FILES = 2;

/** The `test` script of package.json without its files. */
export const TEST_COMMAND = "TSX_TSCONFIG_PATH=apps/web/tsconfig.json node --no-wasm-code-gc --import tsx --test";

/** A node:test reporter: how many tests passed, which files this crash ended, and how many other failures there were. */
export async function* reporter(events) {
  const saidCrash = new Set();
  const failures = [];
  let passed = 0;
  for await (const { type, data } of events) {
    if (type === "test:stderr" && CRASH.test(data.message.trimEnd())) saidCrash.add(resolve(data.file));
    if (type === "test:fail" && data.todo === undefined) failures.push(data);
    // A file without a test passes under its own path, and a skipped test passes too.
    if (type === "test:pass" && data.skip === undefined && data.details?.type !== "suite" && resolve(data.name) !== data.file) passed++;
  }
  // A test file whose process died fails under its own path, with the signal. A failed test inside a file has no signal.
  const crashed = failures
    .filter((f) => f.details.error?.signal && resolve(f.name) === f.file && saidCrash.has(f.file))
    .map((f) => relative(process.cwd(), f.file));
  yield JSON.stringify({ passed, crashed, otherFailures: failures.length - crashed.length });
}
export default reporter;

/**
 * What to run again after both halves ended. `report` is null when a half ended without writing one.
 * `refused` says why a crash is not run again.
 */
export function decide(halves) {
  const crashed = halves.flatMap((half) => half.report?.crashed ?? []);
  if (!crashed.length) return { rerun: [], refused: null };
  const onlyCrashes = halves.every(({ code, report }) => report?.otherFailures === 0 && (code === 0 || report.crashed.length > 0));
  if (!onlyCrashes) return { rerun: [], refused: "something else failed too" };
  if (crashed.length > MAX_CRASHED_FILES) return { rerun: [], refused: `${crashed.length} files crashed, and at most ${MAX_CRASHED_FILES} are run again` };
  return { rerun: crashed, refused: null };
}

const run = (command, args, options) =>
  new Promise((done, failed) => {
    spawn(command, args, options).on("error", failed).on("close", (code) => done(code ?? 1));
  });

async function runHalf(shard, dir, output) {
  const reportFile = join(dir, `report-${shard}.json`);
  const code = await run("npm", ["test"], {
    stdio: ["ignore", output, output],
    env: {
      ...process.env,
      NODE_OPTIONS: [
        `--test-shard=${shard}/2`,
        "--test-reporter=spec --test-reporter-destination=stdout",
        `--test-reporter=${import.meta.url} --test-reporter-destination=${reportFile}`,
      ].join(" "),
    },
  });
  let report = null;
  try {
    report = JSON.parse(readFileSync(reportFile, "utf8"));
  } catch {
    // The runner itself died, or never started.
  }
  if (code === 0 && !report?.passed) {
    console.log(`\n::error title=No test ran::Half ${shard} of the tests ended without a failure, but it ${report ? "ran no test" : "left no report"}.`);
    return { code: 1, report };
  }
  return { code, report };
}

async function main() {
  const dir = mkdtempSync(join(tmpdir(), "ci-tests-"));
  const secondLog = join(dir, "second-half.txt");
  const secondOutput = openSync(secondLog, "w");
  const halves = await Promise.all([runHalf(1, dir, "inherit"), runHalf(2, dir, secondOutput)]);
  closeSync(secondOutput);
  process.stdout.write(readFileSync(secondLog));

  const { rerun, refused } = decide(halves);
  if (refused) console.log(`::error title=Node crashed and nothing was run again::Node itself crashed (${ISSUE}), but ${refused}.`);
  if (!rerun.length) return halves.every((half) => half.code === 0) ? 0 : 1;

  let failed = 0;
  for (const file of rerun) {
    console.log(`\nNode crashed in ${file}. Running that file again, once.`);
    const code = await run("sh", ["-c", `${TEST_COMMAND} "$1"`, "sh", file], { stdio: "inherit" });
    if (code !== 0) failed = 1;
    const [level, result] = code === 0 ? ["warning", "passed"] : ["error", "failed again"];
    console.log(`::${level} file=${file},title=Node crashed and this file was run again::Node itself crashed in ${file} (${ISSUE}) and nothing else failed. Run again once, the file ${result}. The crash is in the log of this step.`);
  }
  return failed;
}

// Not import.meta.main: Node before 24.2 does not have it, and the check would be green without a test.
// Not a top-level await: tsx loads this file as CommonJS for its tests.
if (basename(process.argv[1] ?? "") === basename(import.meta.url)) main().then((code) => (process.exitCode = code));
