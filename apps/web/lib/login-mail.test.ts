// What the sign-in page says after "send link" is decided by whether the mail went out. The page's own action runs
// against a real database and Auth.js; only Resend's answer is made up. The addresses carry MARK, so a quote of them shows.
import "next/dist/server/node-environment-baseline";
import { migrated } from "./db/test-db";
import test, { after, before, mock } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { format } from "node:util";
import { sql } from "drizzle-orm";
import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { ResponseCookies } from "next/dist/server/web/spec-extension/cookies";
import { db } from "./db";
import { users } from "./db/schema";
import { AUTH } from "./i18n/dict/auth";
import { hashUserPassword } from "./password";

process.env.AUTH_SECRET = "only-for-this-test";
delete process.env.AUTH_URL;
delete process.env.RESEND_BASE_URL;
const NEXT = "/settings/account";
const LEAK = /MARK|example\.com|callback\/resend|token=/i;
const NOT_SENT = "登录邮件没有发出去。可以再试一次；如果设过密码，也可以改用密码登录。";
const CHECK_ADDRESS = "登录邮件没有发出去。请检查邮箱地址是否正确。";

type Actions = typeof import("../app/(auth)/login/actions");
let actions: Actions;
before(async () => {
  await migrated();
  actions = await import("../app/(auth)/login/actions");
  await db.insert(users).values([{ email: "mark-link@example.com" }, { email: "mark-password@example.com", passwordHash: await hashUserPassword("MARK-right") }]);
});
const env = { key: process.env.RESEND_API_KEY, vercel: process.env.VERCEL };
const setEnv = (key?: string, vercel?: string) => {
  for (const [name, value] of [["RESEND_API_KEY", key], ["VERCEL", vercel]] as const) if (value === undefined) delete process.env[name]; else process.env[name] = value;
};
after(() => setEnv(env.key, env.vercel));

/** Runs an action the way Next.js does, inside a request. */
function inRequest<T>(run: () => Promise<T>): Promise<T> {
  const cookies = new ResponseCookies(new Headers());
  const request = { type: "request", phase: "action", headers: new Headers({ host: "localhost:3000", "x-forwarded-proto": "http" }), cookies, mutableCookies: cookies, userspaceMutableCookies: cookies };
  return workAsyncStorage.run({ route: "/login" } as never, () => workUnitAsyncStorage.run(request as never, run));
}

/** Where "send link" leaves the person: the address they are sent to, or what the form gets back. And what was logged and mailed. */
async function sendLink(email: string, answer?: () => Promise<Response>) {
  const lines: string[] = [], mails: string[] = [];
  const spies = [
    ...(["error", "warn", "log", "info", "debug"] as const).map((k) => mock.method(console, k, (...a: unknown[]) => { lines.push(format(...a)); })),
    mock.method(globalThis, "fetch", async (url: unknown, init?: RequestInit) => {
      assert.equal(String(url), "https://api.resend.com/emails");
      mails.push(String(init?.body));
      return answer!();
    }),
  ];
  const form = new FormData();
  form.set("email", email); form.set("next", NEXT);
  let to: string | undefined, back: unknown;
  try {
    back = await inRequest(() => actions.sendLink(null, form));
    await new Promise((r) => setTimeout(r, 20)); // a rejection nobody handled would surface now and fail the test
  } catch (e) {
    to = String((e as { digest?: string }).digest).match(/^NEXT_REDIRECT;\w+;(.*);\d+;$/)?.[1];
    if (!to) throw e;
  } finally { spies.forEach((s) => s.mock.restore()); }
  return { to, back, log: lines.join("\n"), mails };
}

const refuse = (statusCode: number, name: string) => async () => Response.json({ statusCode, name, message: "MARK@example.com may not" }, { status: statusCode });
const accept = async () => Response.json({ id: "1" });
const FAILS: [name: string, code: string, answer: () => Promise<Response>][] = [
  ["refuses the address", "HTTP-403-validation_error", refuse(403, "validation_error")],
  ["has had too many", "HTTP-429-rate_limit_exceeded", refuse(429, "rate_limit_exceeded")],
  ["is broken", "HTTP-500-application_error", async () => new Response("<h1>MARK</h1>", { status: 500 })],
  ["cannot be reached", "application_error", async () => { throw new TypeError("fetch failed: MARK"); }],
];

for (const [name, code, answer] of FAILS) test(`Resend ${name}: the form says the mail was not sent, and the log says why`, async () => {
  setEnv("fake");
  const { to, back, log } = await sendLink("mark-new@example.com", answer);
  assert.equal(to, undefined);
  assert.deepEqual(back, { error: NOT_SENT, email: "mark-new@example.com" });
  assert.doesNotMatch(log, LEAK);
  assert.match(log, new RegExp(`^\\[webdeck\\] sign-in .*"code":"${code}"`));
});

test("no key on Vercel: not sent, and nothing of the mail is printed", async () => {
  setEnv(undefined, "1");
  const { to, back, log } = await sendLink("mark-new@example.com");
  assert.equal(to, undefined);
  assert.deepEqual(back, { error: NOT_SENT, email: "mark-new@example.com" });
  assert.doesNotMatch(log, LEAK);
  assert.match(log, /"code":"not-configured"/);
});

test("the database refuses: not sent", async () => {
  setEnv("fake");
  for (const table of ["users", "verification_tokens"]) {
    await db.execute(sql.raw(`alter table "${table}" rename to "${table}_gone"`));
    try {
      const { to, back, log } = await sendLink("mark-new@example.com", accept);
      assert.equal(to, undefined);
      assert.deepEqual(back, { error: NOT_SENT, email: "mark-new@example.com" });
      assert.doesNotMatch(log, LEAK);
    } finally { await db.execute(sql.raw(`alter table "${table}_gone" rename to "${table}"`)); }
  }
});

test("an address Auth.js does not take: not sent, and the person is asked to check it", async () => {
  setEnv("fake");
  for (const email of ['"mark"@example.com', "mark", ""]) {
    const { to, back, log, mails } = await sendLink(email, accept);
    assert.equal(to, undefined);
    assert.deepEqual(back, { error: CHECK_ADDRESS, email });
    assert.deepEqual(mails, []);
    assert.doesNotMatch(log, LEAK);
  }
});

test("after a failure a second try that goes out says sent, and its link leads to the page asked for", async () => {
  setEnv("fake");
  await sendLink("mark-new@example.com", refuse(500, "application_error"));
  const { to, mails } = await sendLink("mark-new@example.com", accept);
  assert.equal(to, "/login?sent=1");
  assert.equal(mails.length, 1);
  const link = new URL(JSON.parse(mails[0]).text.match(/http\S+/)[0]);
  assert.match(link.searchParams.get("callbackUrl")!, new RegExp(`${NEXT}$`));
});

test("no key on one's own machine: the mail is printed and counts as sent", async () => {
  setEnv();
  const { to, log } = await sendLink("mark-new@example.com");
  assert.equal(to, "/login?sent=1");
  assert.match(log, /callback\/resend/);
});

test("nobody can tell from the answer whether an address has an account", async () => {
  setEnv("fake");
  const seen = async (email: string, answer: () => Promise<Response>) => {
    const { to, back, log } = await sendLink(email, answer);
    return { to, back: back && { ...back, email: "" }, log };
  };
  for (const answer of [accept, ...FAILS.map(([, , a]) => a)]) {
    const nobody = await seen("mark-nobody@example.com", answer);
    assert.deepEqual(await seen("mark-link@example.com", answer), nobody);
    assert.deepEqual(await seen("mark-password@example.com", answer), nobody);
  }
});

test("both sentences exist in English", () => {
  for (const said of [NOT_SENT, CHECK_ADDRESS]) assert.match(AUTH[said] ?? "", /was not sent/);
});

test("whoever sends a mail looks at whether it went out", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const ignored = ["lib", "app"].flatMap((dir) => readdirSync(`${root}${dir}`, { recursive: true, encoding: "utf8" }).map((f) => `${dir}/${f}`))
    .filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".test.ts"))
    .filter((f) => /^\s*(?:await |void )?sendEmail\(/m.test(readFileSync(root + f, "utf8")));
  // Known: the invitation's page shows the link to copy instead, and the notice to the old address has nobody to tell.
  assert.deepEqual(ignored.sort(), ["app/(admin)/settings/actions.ts", "app/api/account/confirm-email/route.ts"], "use what sendEmail returns: { ok: false } means the mail was not sent");
});
