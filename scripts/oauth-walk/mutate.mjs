// Temporary: takes each guard out, one at a time, and expects a test to go red. mutate.mjs <shard> <of>; "old" runs the new tests on the code of main.
import { execSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, rmSync } from "node:fs";
const L = "apps/web/lib/", P = L + "oauth/providers.ts", A = L + "oauth/accounts.ts", C = L + "oauth/callback.ts", U = L + "auth.ts", W = L + "account-password.ts", F = L + "first-link.ts", R = L + "password-reset.ts";
const S = "apps/web/app/(admin)/settings/account/actions.ts", G = "apps/web/app/(auth)/login/actions.ts";
const IN = L + "oauth/sign-in.test.ts", BIND = L + "oauth/bind.test.ts", GONE = L + "unused-account.test.ts", N = L + "unused-account.ts", WS = L + "workspace.ts", O = "apps/web/app/onboarding/actions.ts", FP = L + "first-link-page.ts", OFF = L + "oauth/off.test.ts", MANY = L + "oauth/at-once.test.ts";
const CHECKS = 'checks: ["pkce" as const, "state" as const, "nonce" as const]';
/** what is taken out, file, what is there, what is put instead, the test file that must fail */
const PARTS = [
  ["the signature", P, "if (r.ok) await checkSigned(by, (await r.json()).id_token);", "", IN],
  ["RS256 only", P, '{ algorithms: ["RS256"] }', "{}", null], // the keys that are taken are RSA keys, so this one is a second guard
  ["the issuer a key signs for", P, " && textIn(key.issuer).replace(\"{tenantid}\", textIn(claims.tid)) === claims.iss", "", IN],
  ["that the tenant is an id", P, "GUID.test(textIn(claims.tid)) && ", "", null], // the issuer of the key refuses it too
  ["that there is an oid", P, '|| !GUID.test(textIn(oid))', "", IN],
  ["the state", P, CHECKS, 'checks: ["pkce" as const, "nonce" as const]', IN],
  ["PKCE", P, CHECKS, 'checks: ["state" as const, "nonce" as const]', IN],
  ["the nonce", P, CHECKS, 'checks: ["pkce" as const, "state" as const]', IN],
  ["the three permissions", P, 'scope: "openid email profile"', 'scope: "openid email profile User.Read"', IN],
  ["the tenant in the id", P, "id: `${tid}.${oid}`.toLowerCase()", "id: String(oid).toLowerCase()", IN],
  ["oid and not sub", P, "id: `${tid}.${oid}`.toLowerCase()", "id: String(claims.sub)", IN],
  ["Microsoft proves no address", P, "toLowerCase(), proven: false", "toLowerCase(), proven: true", IN],
  ["Google says it is confirmed", P, "claims.email_verified === true && (", "(", IN],
  ["Google speaks for the address", P, 'proven: claims.email_verified === true && (email.endsWith("@gmail.com") || !!textIn(claims.hd))', "proven: claims.email_verified === true", IN],
  ["Gmail and not what ends like it", P, 'endsWith("@gmail.com")', 'endsWith("gmail.com")', IN],
  ["what of theirs is kept", P, "    account: () => ({}),\n", "", null], // lib/oauth/accounts writes the row, so this one is a second guard
  ["what the account of the row holds", A, "providerAccountId: who.id });", "providerAccountId: who.id, id_token: \"x\" });", IN],
  ["both variables", P, ".every(Boolean)", ".some(Boolean)", OFF],
  ["the site's own address", P, "(atOwnAddress(headers) ? ALL.filter(isOn) : [])", "(headers ? ALL.filter(isOn) : [])", IN],
  ["how long to wait", P, "const ANSWER_WITHIN_MS = 5_000;", "const ANSWER_WITHIN_MS = 500_000;", IN],
  ["that it is down: broken off", P, "    down();\n    throw e;", "    throw e;", IN],
  ["that it is down: an answer", P, "if (answer.status >= 500 || answer.status === 429) down();", "", IN],
  ["our side confirmed the address", A, "!who.proven || !u.emailVerified ||", "!who.proven ||", IN],
  ["their side proves the address", A, "!who.proven || !u.emailVerified ||", "!u.emailVerified ||", IN],
  ["one of each provider, signing in", A, " || await has(tx, u.id, by)) return \"other-way\"", ") return \"other-way\"", IN],
  ["one of each provider, adding", A, '    if (await has(tx, u.id, by)) return "already";\n', "", BIND],
  ["no address, no account", A, '      if (!who.email) return "no-email";\n', "", IN],
  ["what a new account's address counts for", A, "emailVerified: who.proven ? new Date() : null", "emailVerified: new Date()", IN],
  ["all together or nothing", A, "return withTransaction(async (tx) => {\n    // the second", "return (async (run: (tx: Tx) => Promise<Entered>) => run(db as unknown as Tx))(async (tx) => {\n    // the second", IN],
  ["the second try", A, "tries < 2", "tries < 1", MANY],
  ["the version of the sign-in", A, ", eq(sql`coalesce(${users.sessionVersion}, 0)`, user.version)", "", null], // the page finds the sign-in over before
  ["whose it is already", A, 'if (owner) return owner === u.id ? "in" : "taken";', 'if (owner) return "in";', BIND],
  ["two at once", A, ".onConflictDoNothing().returning();\n    return made ?", ".returning();\n    return made ?", MANY],
  ["the note is for this trip", C, " || trip.trip !== digest(state!)", "", BIND],
  ["the note is for who is signed in", C, '(await signedIn())?.id === trip.sub ? { user: trip.sub, version: Number(trip.version) } : "ended"', "{ user: trip.sub, version: Number(trip.version) + 0 * (await signedIn() ? 1 : 1) }", BIND],
  ["no note, nobody let in", C, 'digest(state!)) return "unknown";', 'digest(state!)) return "sign-in";', BIND],
  ["no note, refused at the end", C, '  if (purpose === "unknown") return told(at, "failed");\n', '  if (purpose === "unknown") return await enter(by, who) === "in";\n', BIND],
  ["the note outlives the trip", C, "export const TRIP_SECONDS = 30 * 60;", "export const TRIP_SECONDS = 10 * 60;", BIND],
  ["who was adding is told on the account page", C, ' || (purpose === "unknown" && next === addedAt(by))', "", BIND],
  ["the button in the words for signing up again", G, "offered(await headers()).length ?", "false ?", IN],
  ["no button, no word of one", G, "offered(await headers()).length ?", "true ?", OFF],
  ["unused: a provider made it", N, ", eq(accounts.session_state, UNUSED),", ",", GONE],
  ["unused: no password", N, "isNull(users.passwordHash), ", "", GONE],
  ["unused: no address that waits", N, "isNull(users.pendingEmail), ", "", GONE],
  ["unused: no mail about spending", N, "isNull(users.monthlyAlertMicros), ", "", GONE],
  ["unused: not paying", N, ', eq(users.plan, "free"),', ",", GONE],
  ["unused: nothing points at it", N, "...POINTING.map((c): [PgTable, SQL] => [c.table as PgTable, eq(c, id)]), ", "", GONE],
  ["unused: nothing written", N, "  [generations, eq(generations.userId, id)],\n", "", GONE],
  ["unused: no card approved", N, "  [productCards, eq(productCards.approvedBy, id)],\n", "", GONE],
  ["unused: nothing shared with it", N, '  [deckPermissions, and(eq(deckPermissions.principalKind, "user"), eq(deckPermissions.principalId, id))!],\n', "", GONE],
  ["unused: no personal space made for it", N, "  [orgs, sql`${orgs.settings}->>'personalOf' = ${id}`],\n", "", GONE],
  ["unused: never made a space", WS, '    await tx.insert(members).values({ orgId: org.id, userId, role: "admin" });\n    await markUsed(tx, userId);\n', '    await tx.insert(members).values({ orgId: org.id, userId, role: "admin" });\n', GONE],
  ["unused: never joined one", WS, "onConflictDoNothing();\n    await markUsed(tx, userId);\n", "onConflictDoNothing();\n", GONE],
  ["the lock on the account", N, '.for("update");', ";", MANY],
  ["the version, under the lock", N, ", eq(sql`coalesce(${users.sessionVersion}, 0)`, version)", "", GONE],
  ["whose it is says the sign-in", O, "await removeUnused(u.id, u.sessionVersion ?? 0)", 'await removeUnused(field(formData, "userId") || u.id, u.sessionVersion ?? 0)', GONE],
  ["the account is gone: making a space says so", WS, "    if (!user) return false;\n", '    if (!user) throw new Error("user not found");\n', MANY],
  ["the account is gone: joining says so", WS, "    if (!user) return null;\n", '    if (!user) throw new Error("user not found");\n', MANY],
  ["no half account from Auth.js", U, 'if (round.getStore()) throw new Error("only lib/oauth/accounts makes accounts for a provider"); ', "", IN],
  ["the way on is kept when they have an account", O, "next === safeNext(null) ? ACCOUNT_PAGE : next", "next ? ACCOUNT_PAGE : next", GONE],
  ["the way back from the first mail link", FP, "loginUrl(next)", 'loginUrl("/home")', BIND],
  ["no word of a button that is not there", FP, "bound.some((by) => here.includes(by))", "bound.length", OFF],
  ["the same words for every wrong password", G, "if (error === WRONG && here.length)", 'if (error === WRONG && here.length && (await db.select().from(users).where(eq(users.email, email))).length)', IN],
  ["the way back is on this site", C, "return safeNext(to && to.pathname + to.search + to.hash);", "return kept?.value ?? \"/home\";", IN],
  ["the way on is kept", C, "return loginUrl(why ===", "return loginUrl(\"/home\") && loginUrl(why !== why && why ===", null],
  ["a provider that is off", C, "  if (!isOn(by)) return new Response(null, { status: 404 });\n", "", OFF],
  ["Auth.js adds to nobody", U, "getUser: async () => null, ", "", IN],
  ["any way in from before", W, ", exists(db.select({ userId: accounts.userId }).from(accounts).where(eq(accounts.userId, users.id)))", "", IN],
  ["the first mail link takes them off", F, ", providers: true }", " }", IN],
  ["a reset nobody confirmed takes them off", R, "providers: ends.providers || u.revokesAnyway", "providers: ends.providers", BIND],
  ["a reset with the box ticked", R, "providers: ends.providers || u.revokesAnyway", "providers: u.revokesAnyway", BIND],
  ["a change with the box ticked", S, ', providers: formData.has("unbind")', "", BIND],
  ["taking off ends the other sign-ins", W, "  await tx.update(users).set({ sessionVersion: sql`coalesce(${users.sessionVersion}, 0) + 1` }).where(eq(users.id, userId));\n", "", BIND],
  ["the password, before adding", S, '  if ("refused" in current) redirect(`${PAGE}?link=${current.refused}&by=${by}`);\n  const page', '  if ("refused" in current) Object.assign(current, { version: 0 });\n  const page', BIND, true],
  ["the way on is on this site", G, 'const next = safeNext(formData.get("next")), by = offered', 'const next = String(formData.get("next")), by = offered', null], // Auth.js holds to its own site too, and loginUrl does
];
const run = (file) => {
  const { stdout, status } = spawnSync("node", ["--no-wasm-code-gc", "--import", "tsx", "--test", "--test-reporter=spec", file], { encoding: "utf8", timeout: 200_000, env: { ...process.env, TSX_TSCONFIG_PATH: "apps/web/tsconfig.json" } });
  const lines = (stdout ?? "").split("\n"), end = lines.findIndex((l) => /failing tests/.test(l));
  return { status, red: [...new Set(lines.slice(0, end < 0 ? undefined : end).filter((l) => /^\s*✖/.test(l)).map((l) => l.trim()))], green: lines.filter((l) => /^\s*✔/.test(l)).length };
};
let missed = 0;
if (process.argv[2] === "old") {
  // the tests of the second round on the site as it was after the first: its own files go back, the tests and their helpers stay
  const FIRST = "bd66406b9551cf179c237c6439014a1fc2ab1a23";
  for (const f of execSync(`git -c core.quotepath=off diff --name-only ${FIRST} HEAD -- apps/web`).toString().trim().split("\n").filter((f) => !/\.test\.ts$|oauth\/test-/.test(f) && f !== N)) execSync(`git checkout -q ${FIRST} -- "${f}"`);
  writeFileSync(C, readFileSync(C, "utf8") + '\nexport { LINK_COOKIE as TRIP_COOKIE };\n');
  for (const f of [BIND, IN, OFF, GONE]) { const r = run(f); console.log(`FIRST ROUND ${f}: ${r.red.length} red, ${r.green} green\n    ${r.red.join("\n    ")}`); if (!r.red.length) missed++; }
  process.exit(missed ? 1 : 0);
}
const [shard, of] = process.argv.slice(2).map(Number);
let did = 0, second = 0;
for (const [i, [name, file, from, to, test]] of PARTS.entries()) {
  if (i % of !== shard) continue;
  const was = readFileSync(file, "utf8"), now = was.replace(from, () => to);
  if (now === was) throw new Error(`${name}: nothing to take out`);
  writeFileSync(file, now);
  const r = run(test ?? IN);
  writeFileSync(file, was);
  const caught = r.red.length > 0 && (r.green > 0 || test === OFF); // OFF has two tests, and both are about this
  did++;
  if (!caught && test === null) { second++; console.log(`SECOND GUARD, nothing red without: ${name}`); continue; }
  if (!caught) missed++;
  console.log(`${caught ? "CAUGHT" : "MISSED"} without: ${name} (${r.red.length} red, ${r.green} green)\n    ${r.red.slice(0, 3).join("\n    ")}`);
}
console.log(`${did - missed - second} of ${did} caught, ${second} second guards, ${PARTS.length} in all`);
process.exit(missed ? 1 : 0);
