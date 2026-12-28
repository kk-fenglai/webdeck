// Temporary: takes each guard out, one at a time, and expects its tests to go red. "old" and "refused" run the new tests on the code of main, and on the code that was refused.   mutate.mjs <shard> <of>
import { execSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
const L = "apps/web/lib/", INDEX = L + "db/index.ts", PG = L + "db/limits.test.ts", NEON = L + "db/limits-neon.test.ts", SITE = L + "database-silent.test.ts";
const SCREENS = L + "unsure-screens.test.ts", REMOVE = L + "remove-asks.test.ts", RULE = L + "no-answer.test.ts";
const SLIDES = "apps/web/app/(admin)/slides/actions.ts", PAGES = "apps/web/app/(admin)/pages/actions.ts", DRAFT = "apps/web/components/studio/use-draft.ts", STUDIO = "apps/web/components/slides-studio.tsx";
const ACCOUNT = "apps/web/app/(admin)/settings/account/actions.ts", LOGIN = "apps/web/app/(auth)/login/actions.ts", ONBOARD = "apps/web/app/onboarding/actions.ts";
/** name, file, what is there, what is put instead, the tests that must fail */
const GUARDS = [
  ["closing a connection that failed", INDEX, "    line.close(true);\n", "", [PG, NEON]],
  ["a connection that comes too late", INDEX, /      if \(closed\) \{[\s\S]*?\n      \}\n/, "", [PG]],
  ["the limit of a transaction", INDEX, "Promise.race([run(), limit])", "run()", [PG, NEON]],
  ["not handing a broken connection on", INDEX, "client?.release(broken);", "client?.release();", [PG]],
  ["knowing that a commit was sent", INDEX, "committing = true;", "", [PG, NEON]],
  ["the listener for lost idle connections", INDEX, /  pool\.on\("error".*\n/, "", [PG]],
  ["statement_timeout", INDEX, ", statement_timeout: QUERY_MS", "", [PG]],
  ["connectionTimeoutMillis", INDEX, ", connectionTimeoutMillis: CONNECT_MS", "", [PG]],
  ["the limit of a read", INDEX, "{ ...options, fetchOptions: { signal } }", "options", [NEON]],
  ["writes are not broken off", INDEX, "if (!onlyReads(text)) return http.query(text, values, options);", "", [NEON]],
  ["a WITH that writes is a write", L + "db/driver.ts", " && !WRITES.test(sql)", "", [L + "db/driver.test.ts", NEON]],
  ["a spent budget stops at once", L + "time-budget.ts", "return left ?", "return true ?", [L + "ai/time-budget.test.ts"]],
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
  ["the company form, both ways out", ONBOARD, "if (e instanceof CommitUnknown) return", "if (false) return", [SITE]],
  ["skipping the company", ONBOARD, 'formData.has("skip")', "false", [SITE]],
  ["the invitation", ONBOARD, "if (e instanceof CommitUnknown) redirect", "if (false) redirect", [SITE]],
  ["the invitation does not ask to copy", "apps/web/app/onboarding/page.tsx", 'msg("step.unknown")', 'msg("save.unknown")', [SITE]],
  ["an imported page", PAGES, "e instanceof ConnectorError ? e.cause : e", "e instanceof ConnectorError ? undefined : e", [SITE]],
  ["an access key", "apps/web/app/(admin)/settings/token-actions.ts", '.catch(notSaved(msg("project.create"), msg("token.unknown"))).catch((e: UserError) => e.said)', "", [SITE]],
  ["getLang lets Next's own errors through", L + "i18n/server.ts", "    unstable_rethrow(e);\n", "", [SITE]],
  ["notSaved: nobody knows", L + "errors.ts", "  if (e instanceof CommitUnknown) throw new CommitUnknown(e.cause, unsure);\n", "", [SITE]],
  ["notSaved: certainly not", L + "errors.ts", "throw e instanceof UserError ? e : new UserError(describeFailure(e, said, { stage: \"save\" }), { cause: e });", "throw e;", [SITE]],
  ["a number", SLIDES, '.catch(notSaved(msg("save.failed")))', "", [SITE, SCREENS]],
  ["new slides", SLIDES, '.catch(notSaved(msg("project.create")))', "", [SITE]],
  ["a new page", PAGES, '.catch(notSaved(msg("project.create")))', "", [SITE]],
  ["a text given up", SLIDES, '.catch(notSaved(msg("project.info"), msg("step.unknown")))', "", [SITE]],
  ["a text given up is kept once", SLIDES, /      if \(newest\?\.note.*\n/, "", [SCREENS]],
  ["going back, slides", SLIDES, '.catch(notSaved(msg("version.restore"), msg("step.unknown")))', "", [SITE]],
  ["going back, a page", PAGES, '.catch(notSaved(msg("version.restore"), msg("step.unknown")))', "", [SITE]],
  ["deleting slides", SLIDES, '.catch(notSaved(msg("project.delete"), msg("step.unknown")))', "", [SITE]],
  ["deleting a page", PAGES, '.catch(notSaved(msg("project.delete"), msg("step.unknown")))', "", [SITE]],
  ["a translation", SLIDES, /\n    \.catch\(\(e\) => \{ throw new CommitUnknown\(e, msg\("step\.unknown"\)\); \}\)/, "", [SITE]],
  ["removing a file, the server", "apps/web/app/api/slides/[id]/files/route.ts", '.catch(notSaved(msg("source.remove"), msg("step.unknown")))', "", [REMOVE]],
  ["removing a file, the screen", "apps/web/components/studio/sources.tsx", 'noAnswer(e, "step.unknown")', 'msg("source.remove")', [REMOVE, RULE]],
  ["removing a file, a broken route", "apps/web/components/studio/sources.tsx", 'whyRefused(res.status, json.error, msg("source.remove"), "step.unknown")', 'typeof json.error === "object" ? readMessage(json.error) : msg("source.remove")', [REMOVE]],
  ["the choice about columns, a broken route", "apps/web/components/studio/internal-columns.tsx", 'whyRefused(res.status, json.error, msg("source.choice"), "step.unknown")', 'msg("source.choice")', [REMOVE]],
  ["the choice about columns", "apps/web/components/studio/internal-columns.tsx", 'noAnswer(e, "step.unknown")', 'msg("source.choice")', [REMOVE, RULE]],
  ["an upload", L + "upload-client.ts", '.catch((e) => { throw new UserError(noAnswer(e, "step.unknown")); })', "", [REMOVE]],
  ["a number, the screen", "apps/web/components/slides-data-panel.tsx", 'noAnswer(e, "save.unknown")', 'msg("save.failed")', [RULE]],
  ["sharing", "apps/web/components/share-dialog.tsx", 'noAnswer(e, "step.unknown")', 'msg("save.failed")', [SCREENS]],
  ["an access key, the screen", "apps/web/components/api-tokens.tsx", 'noAnswer(e, "token.unknown")', 'msg("project.create")', [RULE]],
  ["revoking a key", "apps/web/components/api-tokens.tsx", 'noAnswer(e, "step.unknown")', 'msg("project.create")', [RULE]],
  ["deleting, the screen", "apps/web/components/studio/delete-project.ts", 'noAnswer(e, "step.unknown")', 'msg("project.delete")', [SCREENS]],
  ["a new project, the screen", "apps/web/components/shell/new-project.tsx", 'noAnswer(e, "save.unknown")', 'msg("project.create")', [L + "new-project.test.ts"]],
  ["the sentence on /home", "apps/web/components/home/composer.tsx", 'noAnswer(e, "save.unknown")', 'msg("project.create")', [RULE]],
  ["pasting a page", "apps/web/app/(admin)/pages/import/import-page-form.tsx", 'noAnswer(e, "save.unknown")', 'msg("project.create")', [RULE]],
  ["going back, the page's screen", "apps/web/components/page-studio.tsx", 'noAnswer(e, "step.unknown")', 'msg("version.restore")', [RULE]],
  ["going back, the slides' screen", "apps/web/components/slides-studio.tsx", 'noAnswer(e, "step.unknown")', 'msg("version.restore")', [RULE]],
  ["the text of slides", DRAFT, 'noAnswer(e, "form.unanswered")', 'msg("project.info")', [SCREENS]],
  ["what the notes say", DRAFT, "unsure: isUnsure(error)", "unsure: false", [SCREENS]],
  ["a conflict asks again after an answer", DRAFT, "    ask({ ...r.conflict, theirs: draft });\n    setError(null);", "    ask({ ...r.conflict, theirs: draft });", [SCREENS]],
  ["the bar above, failed", STUDIO, 'draft.unsure ? "不确定有没有保存" : "保存失败"', '"保存失败"', [SCREENS]],
  ["the bar above, a conflict", STUDIO, 'draft.unsure || unsureNumber ?', 'unsureNumber ?', [SCREENS]],
  ["the bar above, a number", STUDIO, 'draft.unsure || unsureNumber ?', 'draft.unsure ?', [SCREENS]],
  ["noAnswer lets a redirect through", L + "no-answer.ts", "  unstable_rethrow(e);\n", "", [RULE]],
  ["noAnswer knows an old page", L + "no-answer.ts", 'unstable_isUnrecognizedActionError(e) ? "form.outdated" : unsure', "unsure", [RULE]],
];
const run = (files) => {
  const { stdout, status } = spawnSync("node", ["--no-wasm-code-gc", "--import", "tsx", "--test", "--test-reporter=spec", ...files], { encoding: "utf8", timeout: 240_000, env: { ...process.env, TSX_TSCONFIG_PATH: "apps/web/tsconfig.json" } });
  const lines = (stdout ?? "").split("\n"), end = lines.findIndex((l) => /failing tests/.test(l));
  return { status, red: [...new Set(lines.slice(0, end < 0 ? undefined : end).filter((l) => /^\s*✖/.test(l)).map((l) => l.trim()))], green: lines.filter((l) => /^\s*✔/.test(l)).length };
};
const which = process.argv[2], [shard, of] = process.argv.slice(2).map(Number);
let missed = 0;
if (which === "old") {
  const old = execSync("git diff --name-only --diff-filter=M origin/main fix-base -- apps/web").toString().trim().split("\n").filter((f) => !/\.test\.ts$|test-db/.test(f));
  execSync(`git checkout -q origin/main -- ${old.map((f) => `'${f}'`).join(" ")}`);
  for (const f of [PG, NEON, SITE, L + "db/driver.test.ts"]) { const r = run([f]); console.log(`\nOLD CODE ${f}: ${r.red.length} red, ${r.green} green\n  ${r.red.join("\n  ")}`); if (!r.red.length) missed++; }
}
if (which === "refused") {
  // the second round: the product as it was refused
  const second = execSync("git diff --name-only --diff-filter=M fc952dab fix-base -- apps/web").toString().trim().split("\n").filter((f) => !/\.test\.ts$/.test(f));
  execSync(`git checkout -q fc952dab -- ${second.map((f) => `'${f}'`).join(" ")}`);
  // words that are new, so that the tests can name them; nothing used them then
  execSync("git checkout -q fix-base -- apps/web/lib/i18n/errors.ts");
  for (const f of [SITE, SCREENS, REMOVE, RULE, L + "new-project.test.ts"]) { const r = run([f]); console.log(`\nREFUSED CODE ${f}: ${r.red.length} red, ${r.green} green\n  ${r.red.join("\n  ")}`); if (!r.red.length) missed++; }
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
