// proof.mjs sums|line|refused|before    Takes one part of the change out at a time: the tests have to notice. Then puts it back.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
const L = "apps/web/lib/", A = "apps/web/app/api/", LIMITS = L + "extract/read-limits.ts", TURN = L + "extract/turn.ts";
const TURNS = [L + "upload-turns.test.ts"], SUMS = [L + "extract/read-limits.test.ts"];
const env = { ...process.env, TSX_TSCONFIG_PATH: "apps/web/tsconfig.json" };
const run = (tests) => { const r = spawnSync("node", ["--no-wasm-code-gc", "--import", "tsx", "--test-force-exit", "--test", ...tests], { env, encoding: "utf8", maxBuffer: 1 << 28 }); return { ok: r.status === 0, failed: [...new Set((r.stdout.match(/^✖ .*(?= \()/gm) ?? []))] }; };
let wrong = 0;
const say = (what, noticed, by) => { if (!noticed) wrong++; console.log(noticed ? "noticed" : "NOT NOTICED", what, by.length ? `\n    ${by.join("\n    ")}` : ""); };
const without = (what, file, from, to, tests) => {
  const src = readFileSync(file, "utf8");
  if (src.split(from).length !== 2) { wrong++; return console.log("NOT FOUND", what); }
  writeFileSync(file, src.replace(from, () => to));
  const r = run(tests); writeFileSync(file, src);
  say(what, !r.ok, r.failed);
};
const part = process.argv[2];
const all = part === "before" ? { ok: true } : run(part === "sums" ? SUMS : TURNS);
if (!all.ok) { console.log("red before anything was taken out", all.failed); process.exit(1); }
if (part === "sums") {
without("fetching may take 95 s", LIMITS, "TRANSFER_MS = 90_000", "TRANSFER_MS = 95_000", SUMS);
without("receiving may take 65 s", LIMITS, "RECEIVE_MS = 60_000", "RECEIVE_MS = 65_000", SUMS);
without("reading may take 45 s", LIMITS, "readMs: 40_000", "readMs: 45_000", SUMS);
without("pictures may take 95 s", LIMITS, "PICTURES_MS = 90_000", "PICTURES_MS = 95_000", SUMS);
without("saving may take 25 s", LIMITS, "SAVE_MS = 20_000", "SAVE_MS = 25_000", SUMS);
for (const r of ["slides/[id]/files", "knowledge", "mcp/files"]) without(`${r} has 290 s`, `${A}${r}/route.ts`, "maxDuration = 300", "maxDuration = 290", SUMS);
} else if (part === "line") {
without("waiting may take 95 s", LIMITS, "waitMs: 90_000", "waitMs: 95_000", TURNS);
without("the time is not looked at again when the turn comes", TURN, "    if (Date.now() > begin.by) throw late();\n", "", TURNS);
without("whoever did not wait is told that others are being read", TURN, 'queued ? "file.readersBusy" : "read.internal"', '"file.readersBusy"', TURNS);
} else if (part === "refused") {
without("the stored file of a refused one stays", L + "uploads.ts", "if (!kept) await deleteObject(key);", "", TURNS);
without("a file that an earlier request kept is deleted", L + "uploads.ts", "if (!kept) await", "await", TURNS);
for (const r of ["slides/[id]/files", "knowledge"]) without(`${r} keeps a record of a refused file`, `${A}${r}/route.ts`, "if (e instanceof NotBegun)", "if (false)", TURNS);
} else {
// the way it was before the last moment was counted, with the new test
const OLD = "c23c79b5", NEW = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const swap = (to) => execFileSync("git", ["checkout", "-q", to, "--", "apps/web/lib/extract", "apps/web/lib/connector", "apps/web/lib/uploads.ts", "apps/web/lib/storage.ts", "apps/web/lib/ai/vision.ts", "apps/web/app/api"]);
swap(OLD);
  // its line was in apart.ts, so the clock of the test has to hold there too
  const mine = readFileSync(TURNS[0], "utf8"), clocked = mine.replace("extract[\\\\/]turn|route", "extract[\\\\/](?:turn|apart)|route");
  if (clocked === mine) throw new Error("the clock was not found");
  writeFileSync(TURNS[0], clocked);
  const r = spawnSync("node", ["--no-wasm-code-gc", "--import", "tsx", "--test-force-exit", "--test", ...TURNS], { env, encoding: "utf8", maxBuffer: 1 << 28 });
  console.log(r.stdout.slice(r.stdout.indexOf("failing tests")).split("\n").filter((l) => /^✖|Error \[|^  \S+ !== |upload-turns\.test\.ts:\d+:\d+\)|input did not match/.test(l)).join("\n"));
  const old = { ok: r.status === 0, failed: [] };
  writeFileSync(TURNS[0], mine); swap(NEW);
say("the code before", !old.ok, old.failed);
}
console.log(wrong ? `${wrong} WRONG` : "every one of them was noticed");
process.exit(wrong ? 1 : 0);
