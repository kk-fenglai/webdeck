// What signing in writes to the server log when something goes wrong. Auth.js answers the real requests on a real
// database whose tables are taken away; the address, the token and the password carry MARK, so any quote of them shows.
import { migrated } from "./db/test-db";
import test, { before, mock } from "node:test";
import assert from "node:assert/strict";
import { format } from "node:util";
import { NextRequest } from "next/server";
import { AuthError } from "next-auth";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { users } from "./db/schema";
import { hashUserPassword } from "./password";

process.env.AUTH_SECRET = "only-for-this-test";
delete process.env.RESEND_API_KEY;
process.env.VERCEL = "1"; // where no mail may be printed
delete process.env.AUTH_URL;
const SITE = "http://localhost:3000";
const LEAK = /MARK|Failed query|select |insert into|delete from|params|callback\/resend|token=/i;

type Handler = (req: NextRequest) => Promise<Response>;
let GET: Handler, POST: Handler;
before(async () => {
  await migrated();
  ({ handlers: { GET, POST } } = await import("./auth"));
  await db.insert(users).values({ email: "mark-known@example.com", passwordHash: await hashUserPassword("MARK-right") });
});

async function logged(run: () => Promise<Response>) {
  const lines: string[] = [];
  const spies = (["error", "warn", "log", "info", "debug"] as const).map((k) => mock.method(console, k, (...a: unknown[]) => { lines.push(format(...a)); }));
  try { return { to: (await run()).headers.get("location") ?? "", log: lines.join("\n") }; } finally { spies.forEach((s) => s.mock.restore()); }
}

async function without<T>(table: string, run: () => Promise<T>): Promise<T> {
  await db.execute(sql.raw(`alter table "${table}" rename to "${table}_gone"`));
  try { return await run(); } finally { await db.execute(sql.raw(`alter table "${table}_gone" rename to "${table}"`)); }
}

async function post(path: string, fields: Record<string, string>) {
  const csrf = await GET(new NextRequest(`${SITE}/api/auth/csrf`));
  const { csrfToken } = await csrf.json() as { csrfToken: string };
  const cookie = csrf.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  return POST(new NextRequest(`${SITE}/api/auth/${path}`, {
    method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ ...fields, csrfToken }),
  }));
}
const sendLink = () => post("signin/resend", { email: "mark-new@example.com" });
const openLink = () => GET(new NextRequest(`${SITE}/api/auth/callback/resend?token=MARK-token&email=mark-new%40example.com`));
const password = (email: string, pw = "MARK-wrong") => post("callback/password", { email, password: pw });
const session = () => GET(new NextRequest(`${SITE}/api/auth/session`, { headers: { cookie: "authjs.session-token=MARK-session" } }));

const DATABASE_FAILS: [name: string, table: string, run: () => Promise<Response>, place?: RegExp][] = [
  ["sending a link, looking up the person", "users", sendLink],
  ["sending a link, keeping its token", "verification_tokens", sendLink],
  ["opening a link", "verification_tokens", openLink],
  ["signing in with a password", "users", () => password("mark-known@example.com"), /"stack":\["at [^"]*lib\/auth\.ts:\d+/],
];
for (const [name, table, run, place = /"stack":\["at /] of DATABASE_FAILS) test(`${name} while the database refuses: the log has the kind, the SQLSTATE and the place`, async () => {
  const { log } = await logged(() => without(table, run));
  assert.doesNotMatch(log, LEAK);
  assert.match(log, /\[webdeck\] sign-in .*"type":"(AdapterError|CallbackRouteError)".*"sqlstate":"42P01"/);
  assert.match(log, place);
});

test("an error of Auth.js that nobody caught prints the same way, wherever it is printed", () => {
  const refused = Object.assign(new Error("MARK-message"), { severity: "ERROR", code: "23505", detail: "Key (email)=(MARK) already exists.", constraint: "users_email_unique" });
  const e = new AuthError(Object.assign(new Error("Failed query: MARK"), { cause: refused }) as never); // how Auth.js wraps a failed query
  for (const printed of [format("⨯", e), format(new Error("outer", { cause: e })), format({ e })]) {
    assert.doesNotMatch(printed, LEAK);
    assert.match(printed, /AuthError.*"sqlstate":"23505".*"constraint":"users_email_unique".*"stack":\["at /);
  }
});

const REFUSED: [name: string, type: string, run: () => Promise<Response>][] = [
  ["a wrong password", "CredentialsSignin", () => password("mark-known@example.com")],
  ["a person who does not exist", "CredentialsSignin", () => password("mark-nobody@example.com")],
  ["an expired or unknown link", "Verification", openLink],
  ["a broken session cookie", "JWTSessionError", session],
];
for (const [name, type, run] of REFUSED) test(`${name}: the log has the kind only`, async () => {
  const { log } = await logged(run);
  assert.doesNotMatch(log, LEAK);
  assert.match(log, new RegExp(`\\[webdeck\\] sign-in .*"type":"${type}"`));
});
