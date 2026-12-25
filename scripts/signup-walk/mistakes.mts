// Temporary: one deliberate mistake at a time in a copy of the source, on which lib/signup-proof.test.ts has to fail. Four at once.
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checks, HERE } from "./harness.mts";

const WEB = "apps/web/";
const MISTAKES: [what: string, file: string, from: string, to: string][] = [
  ["the library may use such a link", "lib/auth.ts", "(await needsNewPassword(link.identifier)) ? null : ", ""],
  ["also without a password", "lib/first-link.ts", "isNotNull(users.passwordHash), ", ""],
  ["also when confirmed", "lib/first-link.ts", ", isNull(users.emailVerified))", ")"],
  ["an ended link counts", "lib/first-link.ts", " gt(verificationTokens.expires, new Date()),", ""],
  ["the link stays usable", "lib/first-link.ts", "!(await tx.delete(verificationTokens).where(live(link)).returning()).length", "!(await tx.select().from(verificationTokens).where(live(link))).length"],
  ["connections stay", "lib/first-link.ts", "await tx.update(apiTokens).set({ revokedAt: new Date() })", "await tx.update(apiTokens).set({ revokedAt: null })"],
  ["other devices stay", "lib/first-link.ts", "sessionVersion: sql`coalesce(${users.sessionVersion}, 0) + 1`,", ""],
  ["the address change goes on waiting", "lib/first-link.ts", "pendingEmail: null, pendingEmailHash: null, pendingEmailExpires: null,", ""],
  ["not marked as confirmed", "lib/first-link.ts", "emailVerified: new Date(), ", ""],
  ["earlier tries hold it up", "app/api/account/first-link/route.ts", "await forgetTries({ door: \"account\", id: link.email, headers: req.headers });", ""],
  ["the second press is sent away", "app/api/account/first-link/route.ts", "const settled = !!link.email &&", "const settled = false && !!link.email &&"],
  ["confirming an address vouches", "app/api/account/confirm-email/route.ts", "emailVerified: null, ", ""],
  ["a late new password counts", "app/(admin)/settings/account/actions.ts", "eq(users.passwordHash, passwordHash)", "sql`true`"],
  ["a late connection counts", "app/(admin)/settings/token-actions.ts", "if (u?.sessionVersion !== sessionVersion) return false;", ""],
  ["the page may be kept", "lib/mail-link-page.ts", "\"private, no-store\"", "\"private\""],
  ["another site as the next page", "lib/first-link-page.ts", "safeNext(to && to.pathname + to.search + to.hash)", "q.get(\"callbackUrl\")!"],
];
const { check, end } = checks("mistakes", MISTAKES.length + 1);
const work = mkdtempSync(join(tmpdir(), "mistakes-"));
/** The tests that fail on this source. */
const failing = (tree: string) => new Promise<string[]>((done) => execFile(process.execPath, ["--no-wasm-code-gc", "--import", "tsx", "--test", "--test-reporter=tap", `${WEB}lib/signup-proof.test.ts`],
  { cwd: tree, env: { ...process.env, DATABASE_URL: "", TSX_TSCONFIG_PATH: `${tree}/${WEB}tsconfig.json` }, maxBuffer: 1 << 26 }, (_, out) => done([...out.matchAll(/^(not )?ok \d+ - (.*)$/gm)].flatMap((m) => (m[1] ? [m[2]] : [])).concat(/^# tests 14$/m.test(out) ? [] : ["not all tests ran"]))));
async function lane(n: number) {
  const tree = join(work, String(n));
  execFileSync("scripts/signup-walk/tree.sh", ["HEAD", tree], { cwd: HERE });
  execFileSync("sh", ["-c", `cp ${HERE}/packages/deck/src/*.generated.ts ${tree}/packages/deck/src/`]);
  if (n === 0) { const red = await failing(tree); check("without a mistake every test passes", red.length === 0, red); }
  for (const [what, file, from, to] of MISTAKES.filter((_, i) => i % 4 === n)) {
    const path = `${tree}/${WEB}${file}`, source = readFileSync(path, "utf8");
    writeFileSync(path, source.replace(from, () => to));
    const red = await failing(tree);
    check(what, source.includes(from) && red.length > 0 && !red.includes("not all tests ran"), red);
    writeFileSync(path, source);
  }
}
await Promise.all([0, 1, 2, 3].map(lane));
end();
