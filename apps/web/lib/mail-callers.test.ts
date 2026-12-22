// What people and the log are told when a mail WebDeck sends did not go out, or may not have: an invitation, a new sign-in
// address, the notice to the old one, and an alert. The page's own actions run against a real database; only Resend's answer
// is made up. Addresses and names carry MARK, so a quote of them shows. The sign-in mail has login-mail.test.ts.
import "next/dist/server/node-environment-baseline";
import { migrated } from "./db/test-db";
import test, { before, mock } from "node:test";
import assert from "node:assert/strict";
import { format } from "node:util";
import { eq } from "drizzle-orm";
import { encode } from "next-auth/jwt";
import { NextRequest } from "next/server";
import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { ResponseCookies } from "next/dist/server/web/spec-extension/cookies";
import { newEmailChange } from "./account";
import { db } from "./db";
import { decks, deckVersions, invites, members, notifications, notifyChannels, orgs, publications, users, visitors, visits } from "./db/schema";
import { acceptInvite } from "./workspace";

process.env.AUTH_SECRET = "only-for-this-test";
process.env.RESEND_API_KEY = "fake";
process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
delete process.env.AUTH_URL;
delete process.env.RESEND_BASE_URL;
const LEAK = /MARK|example\.com|invite=|token/i;

let settings: typeof import("../app/(admin)/settings/actions");
let account: typeof import("../app/(admin)/settings/account/actions");
let confirm: typeof import("../app/api/account/confirm-email/route");
let notifyVisit: typeof import("./notify").notifyVisit;
let cookie: string;
before(async () => {
  await migrated();
  [settings, account, confirm, { notifyVisit }] = await Promise.all([import("../app/(admin)/settings/actions"), import("../app/(admin)/settings/account/actions"), import("../app/api/account/confirm-email/route"), import("./notify")]);
  await db.insert(users).values({ id: "admin", email: "mark-admin@example.com" });
  await db.insert(orgs).values({ id: "org", name: "MARK org", slug: "org" });
  await db.insert(members).values({ orgId: "org", userId: "admin", role: "admin" });
  cookie = `authjs.session-token=${await encode({ token: { sub: "admin" }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" })}`;
});

type Answer = (signal?: AbortSignal | null, url?: string) => Promise<Response>;
const refuse: Answer = async () => Response.json({ statusCode: 403, name: "validation_error", message: "MARK@example.com may not" }, { status: 403 });
const accept: Answer = async () => Response.json({ id: "1" });
const silent: Answer = (signal) => new Promise((_, reject) => { signal?.addEventListener("abort", () => reject(signal.reason)); setTimeout(() => reject(new Error("waited for ever")), 1000); });

/** Runs `run` as the signed-in admin while Resend answers so. The address it redirects to, and what was logged. */
async function as(answer: Answer, run: () => Promise<unknown>) {
  const lines: string[] = [], timeout = AbortSignal.timeout.bind(AbortSignal);
  const spies = [
    mock.method(AbortSignal, "timeout", () => timeout(30)),
    mock.method(globalThis, "fetch", (url: unknown, init?: RequestInit) => answer(init?.signal, String(url))),
    ...(["error", "warn", "log", "info", "debug"] as const).map((k) => mock.method(console, k, (...a: unknown[]) => { lines.push(format(...a)); })),
  ];
  const cookies = new ResponseCookies(new Headers());
  cookies.set("authjs.session-token", cookie.split("=")[1]);
  const request = { type: "request", phase: "action", headers: new Headers({ host: "localhost:3000", "x-forwarded-proto": "http", cookie }), cookies, mutableCookies: cookies, userspaceMutableCookies: cookies };
  let to = "";
  try {
    const r = await workAsyncStorage.run({ route: "/settings", incrementalCache: {} } as never, () => workUnitAsyncStorage.run(request as never, run));
    if (r instanceof Response) to = r.headers.get("location") ?? "";
  } catch (e) {
    to = String((e as { digest?: string }).digest).match(/^NEXT_REDIRECT;\w+;(.*);\d+;$/)?.[1] ?? "";
    if (!to) throw e;
  } finally { spies.forEach((s) => s.mock.restore()); }
  return { to: new URL(to || "/", "http://localhost:3000"), log: lines.join("\n") };
}
const form = (fields: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.set(k, v); return f; };

for (const [name, answer, saved, code] of [
  ["went out", accept, "invite", null],
  ["was refused", refuse, "invite-not-sent", "HTTP-403-validation_error"],
  ["may have gone out", silent, "invite-unsure", "timed-out"],
] as const) test(`an invitation whose mail ${name}: the page is told ${saved}, and its link works`, async () => {
  const { to, log } = await as(answer, () => settings.invite("org", form({ email: "mark-guest@example.com" })));
  assert.equal(to.pathname, "/settings");
  assert.deepEqual([...to.searchParams.keys()], ["saved", "link"]);
  assert.equal(to.searchParams.get("saved"), saved);
  if (code) assert.match(log, new RegExp(`^\\[webdeck\\] invite mail .*"code":"${code}"`)); else assert.equal(log, "");
  assert.doesNotMatch(log, LEAK);

  const token = new URL(to.searchParams.get("link")!).searchParams.get("invite")!;
  const [guest] = await db.insert(users).values({ email: `guest-${saved}@example.com` }).returning();
  assert.equal(await acceptInvite(guest.id, token, ""), "org");
  await db.delete(invites);
});

for (const [name, answer, code] of [["goes out", accept, null], ["is refused", refuse, "HTTP-403-validation_error"], ["may have gone out", silent, "timed-out"]] as const) {
  test(`the notice to the old sign-in address ${name}: the address is changed all the same, and only the log ${code ? "says so" : "stays empty"}`, async () => {
    const { token, hash, expiresAt } = newEmailChange(new Date());
    const [u] = await db.insert(users).values({ email: `mark-old-${code}@example.com`, pendingEmail: `mark-new-${code}@example.com`, pendingEmailHash: hash, pendingEmailExpires: expiresAt }).returning();
    const { to, log } = await as(answer, () => confirm.GET(new NextRequest(`http://localhost:3000/api/account/confirm-email?token=${token}`)));
    assert.equal(to.pathname + to.search, "/settings/account?em=changed");
    assert.equal((await db.select().from(users).where(eq(users.id, u.id)))[0].email, `mark-new-${code}@example.com`);
    if (code) assert.match(log, new RegExp(`^\\[webdeck\\] notice to the old sign-in address .*"code":"${code}"`)); else assert.equal(log, "");
    assert.doesNotMatch(log, LEAK);
  });
}

test("asking for a new sign-in address: sent, not sent and unsure are three answers, and the log says why", async () => {
  for (const [answer, search, code] of [[accept, "?em=sent", null], [refuse, "?em=send", "HTTP-403-validation_error"], [silent, "?em=unsure", "timed-out"]] as const) {
    const { to, log } = await as(answer, () => account.requestEmailChange(form({ email: "mark-next@example.com" })));
    assert.equal(to.search, search);
    if (code) assert.match(log, new RegExp(`^\\[webdeck\\] confirmation to the new sign-in address .*"code":"${code}"[^\\n]*$`)); else assert.equal(log, "");
    assert.doesNotMatch(log, LEAK);
  }
});

test("the record of an alert tells a refusal from no answer", async () => {
  await db.insert(decks).values({ id: "deck", orgId: "org", ownerId: "admin", title: "T" });
  await db.insert(deckVersions).values({ id: "ver", deckId: "deck", version: 1, markdown: "", html: "" });
  await db.insert(publications).values({ id: "pub", deckId: "deck", orgId: "org", slug: "s", versionId: "ver", version: 1 });
  await db.insert(visitors).values({ id: "vr", publicationId: "pub", vid: "device" });
  await db.insert(visits).values({ id: "v", visitorId: "vr", publicationId: "pub" });
  for (const answer of [accept, refuse, silent]) await as(answer, () => notifyVisit({ publicationId: "pub", visitId: "v", visitorId: "vr", kind: "first_open" }));
  const rows = await db.select({ status: notifications.status, error: notifications.error }).from(notifications).orderBy(notifications.createdAt);
  assert.deepEqual(rows, [{ status: "sent", error: null }, { status: "failed", error: "HTTP 403 validation_error" }, { status: "failed", error: "timed out" }]);
});

test("the record of a robot's alert keeps the reason, also when the alert may have arrived", async () => {
  await db.delete(notifications);
  await db.insert(notifyChannels).values({ orgId: "org", type: "wecom", config: { webhook: "https://robot.example.com/x" } });
  const robots: Answer[] = [async () => Response.json({ errcode: 0 }), async () => Response.json({ errcode: 93000 }), async () => new Response("", { status: 502 }), silent];
  for (const robot of robots) await as((signal, url) => (url!.includes("robot") ? robot(signal) : accept()), () => notifyVisit({ publicationId: "pub", visitId: "v", visitorId: "vr", kind: "first_open" }));
  const rows = await db.select({ status: notifications.status, error: notifications.error }).from(notifications).where(eq(notifications.channel, "wecom")).orderBy(notifications.createdAt);
  assert.deepEqual(rows, [{ status: "sent", error: null }, { status: "failed", error: "errcode 93000" }, { status: "failed", error: "HTTP 502" }, { status: "failed", error: "timed out" }]);
  await db.delete(notifyChannels);
});

test("one alert channel that never answers neither holds up nor loses the others", async () => {
  await db.delete(notifications);
  await db.insert(notifyChannels).values([
    { orgId: "org", type: "wecom", config: { webhook: "https://robot.example.com/silent" } },
    { orgId: "org", type: "dingtalk", config: { webhook: "https://robot.example.com/ok" } },
  ]);
  let before: unknown[] = [];
  const answer: Answer = async (signal, url) => {
    if (!url!.endsWith("/silent")) return url!.includes("robot") ? Response.json({ errcode: 0 }) : accept();
    // what is recorded while this one is still being waited for
    setTimeout(async () => { before = await db.select({ channel: notifications.channel }).from(notifications); }, 300);
    return new Promise((_, reject) => { signal?.addEventListener("abort", () => setTimeout(() => reject(signal.reason), 600)); setTimeout(() => reject(new Error("waited for ever")), 2000); });
  };
  const { log } = await as(answer, () => notifyVisit({ publicationId: "pub", visitId: "v", visitorId: "vr", kind: "first_open" }));
  const rows = await db.select({ channel: notifications.channel, status: notifications.status, error: notifications.error }).from(notifications).orderBy(notifications.channel);
  assert.deepEqual(rows, [{ channel: "dingtalk", status: "sent", error: null }, { channel: "email", status: "sent", error: null }, { channel: "wecom", status: "failed", error: "timed out" }]);
  assert.equal(before.length, 2);
  assert.equal(log, "");
});

test("a robot's test message: sent, not sent and unsure are three answers, and nothing of the robot's gets into the address", async () => {
  const [robot] = await db.insert(notifyChannels).values({ orgId: "org", userId: "admin", type: "wecom", config: { webhook: "https://robot.example.com/send?key=MARK" } }).returning();
  const broken = (code: string): Answer => async () => { throw new TypeError("fetch failed", { cause: Object.assign(new Error("MARK"), { code }) }); };
  for (const [answer, test] of [
    [async () => Response.json({ errcode: 0 }), "ok"],
    [async () => Response.json({ errcode: 93000, errmsg: "MARK" }), "errcode 93000"], [async () => Response.json({ errcode: "MARK" }), "errcode ?"],
    [async () => new Response("MARK", { status: 404 }), "HTTP 404"], [broken("ENOTFOUND"), "no connection (ENOTFOUND)"],
    [silent, "unsure"], [broken("UND_ERR_SOCKET"), "unsure"], [async () => new Response("MARK", { status: 502 }), "unsure"], [broken("CERT_HAS_EXPIRED"), "unsure"],
  ] as [Answer, string][]) {
    const { to } = await as(answer, () => settings.testChannel("org", form({ channelId: robot.id })));
    assert.equal(to.pathname, "/settings/account");
    assert.deepEqual([...to.searchParams], [["test", test]]);
  }
  await db.delete(notifyChannels);
});
