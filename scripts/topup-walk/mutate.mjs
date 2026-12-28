// Temporary: takes each guard out, one at a time, and expects a test to go red. mutate.mjs <shard> <of>; "old" runs the new tests on the code of main.
import { execSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, rmSync } from "node:fs";
const L = "apps/web/lib/", T = L + "topup.ts", G = L + "ledger.ts", A = L + "account-alerts.ts", R = "apps/web/app/api/stripe/webhook/route.ts", P = "apps/web/app/(admin)/settings/balance/page.tsx", D = "docs/deploy-vercel.md";
const ONE = L + "topup.test.ts", MANY = L + "topup-at-once.test.ts", MODE = 'process.env.VERCEL_ENV === "production" ? "live" : "test"';
const LOCK = "    await topUp(entry, tx);", TAKE = "await goneFrom(api, p.id) * MICROS_PER_CENT)";
/** what is taken out, file, what is there, what is put instead, the test file that must fail */
const PARTS = [
  ["the signature", T, "return api.webhooks.constructEvent(body, signature ?? \"\", secret);", "return JSON.parse(body) as Stripe.Event;", ONE],
  ["how old a notice may be", T, "signature ?? \"\", secret)", "signature ?? \"\", secret, 1e9)", ONE],
  ["the body as it came", R, "readNotice(await req.text()", "readNotice(JSON.stringify(await req.json())", ONE],
  ["live money only on the live site", T, MODE, '"(live|test)"', ONE],
  ["test money only elsewhere", T, MODE, 'process.env.VERCEL_ENV === "production" ? "live" : "(live|test)"', ONE],
  ["the kind of key", T, "!new RegExp(`^[sr]k_${mode}_`).test(key)", "!mode", ONE],
  ["the switch", T, 'process.env.TOPUP_ENABLED === "1" && ', "", ONE],
  ["only 1 switches on", T, 'process.env.TOPUP_ENABLED === "1"', "!!process.env.TOPUP_ENABLED", ONE],
  ["the switch, for an order", T, "topups() ? stripe() : null", "stripe()", ONE],
  ["the switch, on the page", P, "{topups() && (", "{(", ONE],
  ["notices while switched off", T, "const api = stripe(), secret = noticeSecret();", "const api = topups() ? stripe() : null, secret = noticeSecret();", ONE],
  ["the amounts", T, " || !TOPUPS.includes(dollars)", "", ONE],
  ["orders in an hour", T, "    await withTransaction((tx) => countUse(tx, user.id, \"topup\"));\n", "", ONE],
  ["cards only", T, "      allowed_payment_method_types: [\"card\"],\n", "", ONE],
  ["dollars only", T, "      adaptive_pricing: { enabled: false },\n", "", ONE],
  ["the currency", T, " || p.currency !== \"usd\"", "", ONE],
  ["that it was paid", T, "p.status !== \"succeeded\" || p.currency", "p.currency", ONE],
  ["all of it", T, " || p.amount_received !== p.amount", "", ONE],
  ["what was asked for", T, " || String(p.amount) !== p.metadata[CENTS]", "", ONE],
  ["payments for something else", T, "  if (!userId) return null;\n", "", ONE],
  ["no more than was paid", T, `Math.min(paid.micros, ${TAKE}`, `(${TAKE}`, ONE],
  ["refunds that failed", T, 'r.status !== "failed" && ', "", ONE],
  ["refunds called off", T, ' && r.status !== "canceled"', "", ONE],
  ["disputes that only ask or were won", T, ".filter((d) => BANK_HAS_IT.has(d.status))", "", ONE],
  ["disputes in an appeal", T, ', "appeal_needs_response", "appeal_under_review"', "", ONE],
  ["disputes in another currency", T, '(currency === "usd" ? amount : Infinity)', "amount", ONE],
  ["the payment before its refund", T, LOCK, "", ONE],
  ["refunds called off, the notice", T, ' case "refund.updated":', "", ONE],
  ["below zero", G, "${o.paymentId}, true)`", "${o.paymentId}, false)`", ONE],
  ["the same twice", G, "  if (!change) return;\n", "", ONE],
  ["the lock before Stripe is asked", T, [[LOCK, "    const gone = await goneFrom(api, p.id);\n" + LOCK], [TAKE, "gone * MICROS_PER_CENT)"]], "", MANY],
  ["what was taken, read under the lock", G, [["const change = -o.micros - (taken ?? 0)", "const change = -o.micros"]], "", MANY],
  ["Stripe comes again after a failure", R, "status: 500", "status: 200", ONE],
  ["the number of the payment in the log", R, "payment: about.payment, ", "", ONE],
  ["one mail", A, "  if (!mine) return;\n", "", ONE],
  ["mail for payments only", R, "paid && !about.takenBack", "paid", ONE],
  ["no mail below zero", A, "held.left >= 0 && ", "", ONE],
  ["whose payment", T, "p.metadata[USER] !== userId || p.status", "p.status", ONE],
  ["what an address may name", T, "!/^cs_\\w{1,200}$/.test(sessionId)", "false", ONE],
  ["paid, on coming back", T, ' || p.status !== "succeeded") return null;\n    const [added]', ") return null;\n    const [added]", ONE],
  ["the words below zero", P, "{balance < 0 && ", "{false && ", ONE],
  ["how long to wait for Stripe", T, "timeout: ANSWER_WITHIN_MS, ", "", ONE],
  ["the query: what came after", D, "when left_now < since", "when left_now < worth", ONE],
  ["the query: turns given back", D, "from entries where kind = 'topup' or", "from entries where kind in ('topup', 'refund') or", ONE],
  ["the query: refunded already", D, "case when worth < paid then", "case when false then", ONE],
];
const run = (file) => {
  const { stdout, status } = spawnSync("node", ["--no-wasm-code-gc", "--import", "tsx", "--test", "--test-reporter=spec", file], { encoding: "utf8", timeout: 200_000, env: { ...process.env, TSX_TSCONFIG_PATH: "apps/web/tsconfig.json" } });
  const lines = (stdout ?? "").split("\n"), end = lines.findIndex((l) => /failing tests/.test(l));
  return { status, red: [...new Set(lines.slice(0, end < 0 ? undefined : end).filter((l) => /^\s*✖/.test(l)).map((l) => l.trim()))], green: lines.filter((l) => /^\s*✔/.test(l)).length };
};
let missed = 0;
if (process.argv[2] === "old") {
  for (const f of execSync("git -c core.quotepath=off diff --name-only origin/main HEAD -- apps/web").toString().trim().split("\n").filter((f) => !/\.test\.ts$|test-stripe|real-postgres|package\.json/.test(f))) {
    if (spawnSync("git", ["cat-file", "-e", `origin/main:${f}`]).status === 0) execSync(`git checkout -q origin/main -- "${f}"`); else if (existsSync(f)) rmSync(f);
  }
  for (const f of [ONE, MANY]) { const r = run(f); console.log(`OLD CODE ${f}: ${r.red.length} red, ${r.green} green`); if (!r.red.length || r.green) missed++; }
  process.exit(missed ? 1 : 0);
}
const [shard, of] = process.argv.slice(2).map(Number);
let did = 0;
for (const [i, [name, file, from, to, test]] of PARTS.entries()) {
  if (i % of !== shard) continue;
  const was = readFileSync(file, "utf8");
  const now = (Array.isArray(from) ? from : [[from, to]]).reduce((s, [a, b]) => { const next = s.replace(a, () => b); if (next === s) throw new Error(`${name}: nothing to take out`); return next; }, was);
  writeFileSync(file, now);
  const r = run(test);
  writeFileSync(file, was);
  const caught = r.red.length > 0 && r.green > 0;
  if (!caught) missed++;
  did++;
  console.log(`${caught ? "CAUGHT" : "MISSED"} without: ${name} (${r.red.length} red, ${r.green} green)\n    ${r.red.slice(0, 3).join("\n    ")}`);
}
console.log(`${did - missed} of ${did} caught, ${PARTS.length} in all`);
process.exit(missed ? 1 : 0);
