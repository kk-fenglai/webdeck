// Temporary: takes back one part of the change at a time; the test has to go red each time. Each on a copy of its own, four at once.
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const TESTS = ["apps/web/lib/alert-reason.test.ts", "apps/web/lib/webhook.test.ts", "apps/web/lib/db/alert-target.test.ts", "apps/web/lib/i18n/errors.test.ts"], PASS = 34;
const REASONS = "apps/web/lib/alert-reasons.ts", RECORD = "apps/web/app/(studio)/slides/[id]/alert-record.tsx", WORDS = "apps/web/lib/i18n/errors.ts", DECK = "apps/web/lib/i18n/dict/deck.ts", HOOK = "apps/web/lib/webhook.ts", ACTIONS = "apps/web/app/(admin)/settings/actions.ts";
const cases = [
  ["nothing"],
  // one entry of the table at a time
  ...['"93000": "robot.address", ', '"93004": "robot.address", ', '"93008": "robot.address",', '"45009": "alert.notSent", ', '"45033": "alert.notSent",', '"400013": "robot.address", ', '"400101": "robot.address", ', '"400102": "robot.address", ', '"400106": "robot.address",',
    '"310000": "robot.refused",', '"410100": "alert.notSent",', 'missing_api_key: "alert.notSent", ', ' invalid_api_key: "alert.notSent",', 'restricted_api_key: "alert.notSent", ', 'suspended_api_key: "alert.notSent",', 'daily_quota_exceeded: "alert.notSent", ',
    'monthly_quota_exceeded: "alert.notSent", ', 'rate_limit_exceeded: "alert.notSent", ', 'invalid_from_address: "alert.notSent",'].map((entry) => [`the table's ${entry.trim()}`, REASONS, entry, ""]),
  ["WeCom's -1", REASONS, '"-1": "alert.notSent", "45009"', '"45009"'],
  ["DingTalk's -1", REASONS, '"-1": "alert.notSent", "410100"', '"410100"'],
  // one reason of the list at a time
  ...["TOO_MANY", "MERGED", "NOT_FINISHED"].map((name) => [`the reason ${name}`, REASONS, new RegExp(`  \\[${name}, "[^\n]*\n`), ""]),
  ...['robot', 'not configured', 'timed out', 'no answer', 'no connection', 'errcode', 'HTTP'].map((name) => [`the reason ${name}`, REASONS, new RegExp(`  \\["${name}[^\n]*\n`), ""]),
  ["an error nobody knows says no more than that it failed", REASONS, '?? "alert.failed";\n\n', '?? "alert.notSent";\n\n'],
  ["the same for a robot", REASONS, '?? "alert.failed";\n\n', '?? "robot.address";\n\n'],
  ["validation_error says no more", REASONS, 'missing_api_key: ', 'validation_error: "alert.notSent", missing_api_key: '],
  ["DingTalk's 300001 says no more", REASONS, '"400013": ', '"300001": "robot.address", "400013": '],
  ["after a 5xx nobody can tell", REASONS, 'why.startsWith("HTTP 5") ? "alert.unsure" : ', ""],
  ["without a connection it certainly was not sent", REASONS, /NEVER_CONNECTED\.includes\([^?]*\? "alert\.notSent" : "alert\.unsure"\)/, '"alert.unsure")'],
  ...["robot.address", "robot.refused", "alert.notSent", "alert.unsure", "alert.failed", "alert.tooMany", "alert.merged"].flatMap((code) => ["zh", "en"].map((lang) => [`the words of ${code} in ${lang}`, WORDS, new RegExp(`(?<="${code}": \\{[^\\n]*${lang}: ")[^"]*`), lang === "zh" ? "别的话" : "Other words"])),
  ["the English title", DECK, '提醒记录: "Alerts"', '提醒记录: "Alerts sent"'],
  ["the names of the channels", RECORD, "CHANNELS[n.channel] && t(CHANNELS[n.channel])", "n.channel"],
  ["a test message has the same words", ACTIONS, 'if (end === "robot.address" || end === "robot.refused")', "if (false)"],
  ["no code in the address of the account page", ACTIONS, 'notSent: (why) => alertSays(c.type, why)', 'notSent: (why) => why as "robot.address"'],
  ["an address of an earlier version shows no code", HOOK, 'sentence(lang, msg("alert.failed"))', 'sentence(lang, msg("alert.failed")) + ": " + test'],
  ["an address of an earlier version still says that it failed", HOOK, '(test === "failed" || KNOWN.test(test))', 'test === "failed"'],
];
const here = process.cwd(), home = mkdtempSync(`${tmpdir()}/undo-`);
async function run([name, path, from, to], i) {
  const at = `${home}/${i}`;
  for (const dir of ["apps", "packages", "scripts", "package.json", "tsconfig.json"]) try { cpSync(`${here}/${dir}`, `${at}/${dir}`, { recursive: true, filter: (f) => !/\/(node_modules|\.next)$/.test(f) }); } catch (e) { if (e.code !== "ENOENT") throw e; }
  cpSync(`${here}/node_modules/@webdeck`, `${at}/node_modules/@webdeck`, { recursive: true, verbatimSymlinks: true });
  const { readdirSync } = await import("node:fs");
  for (const e of readdirSync(`${here}/node_modules`)) if (e !== "@webdeck" && e !== "web") symlinkSync(`${here}/node_modules/${e}`, `${at}/node_modules/${e}`);
  symlinkSync("../apps/web", `${at}/node_modules/web`);
  if (path) {
    const now = readFileSync(`${at}/${path}`, "utf8");
    const found = typeof from === "string" ? now.split(from).length - 1 : [...now.matchAll(new RegExp(from, "g"))].length;
    if (found !== 1) throw new Error(`there ${found} times: ${from}`);
    writeFileSync(`${at}/${path}`, now.replace(from, () => to));
  }
  let out = "";
  const child = spawn("node", ["--no-wasm-code-gc", "--import", "tsx", "--test", "--test-reporter=tap", ...TESTS], { cwd: at, env: { ...process.env, TSX_TSCONFIG_PATH: `${at}/apps/web/tsconfig.json` } });
  child.stdout.on("data", (d) => { out += d; });
  const code = await new Promise((r) => child.on("close", r));
  const red = [...out.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map((m) => m[1]).filter((n) => !n.endsWith(".ts"));
  const good = path ? code !== 0 && red.length > 0 : code === 0 && out.includes(`\n# pass ${PASS}\n`);
  console.log(`${good ? "ok  " : "FAIL"} taken back: ${name}: ${red.length ? `red: ${red.join(" | ").slice(0, 300)}` : `green, ended with ${code}`}`);
  if (!good) console.log(out.slice(-1500));
  return good;
}
const [shard, of] = process.argv.slice(2).map(Number), mine = cases.map((c, i) => [c, i]).filter(([, i]) => i === 0 || i % of === shard), queue = [...mine];
let ok = 0;
await Promise.all([0, 1, 2, 3].map(async () => { for (let next; (next = queue.shift());) if (await run(...next)) ok++; }));
console.log(`taken back: expected ${mine.length}, right ${ok}`);
process.exit(ok === mine.length ? 0 : 1);
