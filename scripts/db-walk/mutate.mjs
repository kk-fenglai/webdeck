// Temporary: takes each guard out, one at a time, and expects its tests to go red. The first shard also runs the new tests on the old code.   mutate.mjs <shard> <of>
import { execSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
const L = "apps/web/lib/", INDEX = L + "db/index.ts", PG = L + "db/limits.test.ts", NEON = L + "db/limits-neon.test.ts", SITE = L + "database-silent.test.ts";
const ACCOUNT = "apps/web/app/(admin)/settings/account/actions.ts", LOGIN = "apps/web/app/(auth)/login/actions.ts", ONBOARD = "apps/web/app/onboarding/actions.ts";
/** name, file, what is there, what is put instead, the tests that must fail */
const GUARDS = [
  ["the look at the clock before the commit", INDEX, "const result = await fn(tx);\n      inTime();", "const result = await fn(tx);", [PG, NEON]],
  ["closing at the limit, and the look before the commit", INDEX, [["const result = await fn(tx);\n      inTime();", "const result = await fn(tx);"], ["      line.close(true);\n      reject", "      reject"]], null, [PG]],
  ["closing at the limit", INDEX, "      line.close(true);\n      reject", "      reject", [PG, NEON]],
  ["the limit of a transaction", INDEX, "Promise.race([run(), limit])", "run()", [PG, NEON]],
  ["not handing a broken connection on", INDEX, "client?.release(broken);\n      if (broken) cut(client);", "client?.release();", [PG]],
  ["cutting the connection of Neon", INDEX, "      if (broken) cut(client);\n    },\n  };\n}\n\n/** Closes", "    },\n  };\n}\n\n/** Closes", [NEON]],
  ["knowing that a commit was sent", INDEX, "committing = true;", "", [PG, NEON]],
  ["the listener for lost idle connections", INDEX, /  pool\.on\("error".*\n/, "", [PG]],
  ["statement_timeout", INDEX, ", statement_timeout: QUERY_MS", "", [PG]],
  ["connectionTimeoutMillis", INDEX, ", connectionTimeoutMillis: CONNECT_MS", "", [PG]],
  ["the limit of a read", INDEX, "{ ...options, fetchOptions: { signal } }", "options", [NEON]],
  ["writes are not broken off", INDEX, "if (!onlyReads(text)) return http.query(text, values, options);", "", [NEON]],
  ["a WITH that writes is a write", L + "db/driver.ts", " && !WRITES.test(sql)", "", [L + "db/driver.test.ts", NEON]],
  ["getLang falls back", L + "i18n/server.ts", "    logFailure(\"language\", e);", "    throw e;", [SITE]],
  ["getLang logs", L + "i18n/server.ts", "    logFailure(\"language\", e);", "", [SITE]],
  ["currentUser fails and is not signed out", L + "tenant.ts", ".where(eq(users.id, session.user.id)).limit(1);", ".where(eq(users.id, session.user.id)).limit(1).catch(() => []);", [SITE]],
  ["the connector: unknown is not a refusal", L + "errors.ts", "e instanceof UserError && !(e instanceof CommitUnknown)", "e instanceof UserError", [SITE]],
  ["the connector: the first commit", L + "connector/pages.ts", ".catch(unsure).catch(refusal)", ".catch(refusal)", [SITE]],
  ["the connector: the page stays", L + "connector/pages.ts", "      if (e instanceof CommitUnknown) unsure(e);\n", "", [SITE]],
  ["the connector: slides", L + "connector/pages.ts", ".catch(unsureOf({ id, kind: \"slides\" }))", "", [SITE]],
  ["change the password", ACCOUNT, "if (e instanceof CommitUnknown)", "if (false)", [SITE]],
  ["reset the password", LOGIN, "if (e instanceof CommitUnknown)", "if (false)", [SITE]],
  ["the first password", "apps/web/app/api/account/first-link/route.ts", "if (e instanceof CommitUnknown)", "if (false)", [SITE]],
  ["sign-in is not called a wrong password", LOGIN, "e instanceof CredentialsSignin", "e instanceof AuthError", [SITE]],
  ["the company form", ONBOARD, "if (e instanceof CommitUnknown) return", "if (false) return", [SITE]],
  ["the personal space and the invitation", ONBOARD, "if (e instanceof CommitUnknown) redirect", "if (false) redirect", [SITE]],
  ["an imported page", "apps/web/app/(admin)/pages/actions.ts", "e instanceof ConnectorError ? e.cause : e", "e instanceof ConnectorError ? undefined : e", [SITE]],
  ["an access key", "apps/web/app/(admin)/settings/token-actions.ts", "if (e instanceof CommitUnknown)", "if (false)", [SITE]],
];
const run = (files) => {
  const { stdout, status } = spawnSync("node", ["--no-wasm-code-gc", "--import", "tsx", "--test", "--test-reporter=spec", ...files], { encoding: "utf8", timeout: 240_000, env: { ...process.env, TSX_TSCONFIG_PATH: "apps/web/tsconfig.json" } });
  const lines = (stdout ?? "").split("\n"), end = lines.findIndex((l) => /failing tests/.test(l));
  return { status, red: [...new Set(lines.slice(0, end < 0 ? undefined : end).filter((l) => /^\s*✖/.test(l)).map((l) => l.trim()))], green: lines.filter((l) => /^\s*✔/.test(l)).length };
};
const [shard, of] = process.argv.slice(2).map(Number);
let missed = 0;
if (shard === 0) {
  const old = execSync("git diff --name-only --diff-filter=M origin/main fix-base -- apps/web").toString().trim().split("\n").filter((f) => !/\.test\.ts$|test-db/.test(f));
  execSync(`git checkout -q origin/main -- ${old.map((f) => `'${f}'`).join(" ")}`);
  for (const f of [PG, NEON, SITE, L + "db/driver.test.ts"]) { const r = run([f]); console.log(`\nOLD CODE ${f}: ${r.red.length} red, ${r.green} green\n  ${r.red.join("\n  ")}`); if (!r.red.length) missed++; }
  execSync("git checkout -q fix-base -- apps/web");
}
for (const [i, [name, file, from, to, tests]] of GUARDS.entries()) {
  if (i % of !== shard) continue;
  const was = readFileSync(file, "utf8");
  const now = (Array.isArray(from) ? from : [[from, to]]).reduce((s, [a, b]) => { const next = s.replace(a, () => b); if (next === s) throw new Error(`${name}: nothing to take out`); return next; }, was);
  writeFileSync(file, now);
  const results = tests.map((t) => [t, run([t])]);
  writeFileSync(file, was);
  const caught = results.some(([, r]) => r.status !== 0);
  if (!caught) missed++;
  console.log(`\n${caught ? "CAUGHT" : "MISSED"} without: ${name}\n${results.map(([t, r]) => `  ${t.split("/").at(-1)}: ${r.red.length} red, ${r.green} green\n    ${r.red.slice(0, 6).join("\n    ")}`).join("\n")}`);
}
process.exit(missed ? 1 : 0);
