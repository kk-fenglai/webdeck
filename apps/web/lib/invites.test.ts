// Who an invitation lets into a company, until when, and what the others are told. The site's own pages and actions run
// against a real database; only the mail service is made up.
import { actAs, form } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { format } from "node:util";
import { and, eq, isNull } from "drizzle-orm";
import { membershipForToken } from "./api-auth";
import { hashToken } from "./api-tokens";
import { db } from "./db";
import { apiTokens, deckPermissions, decks, departmentMembers, departments, invites, members, notifyChannels, orgs, users } from "./db/schema";

process.env.RESEND_API_KEY = "fake";
process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
delete process.env.RESEND_BASE_URL;

const DAY = 24 * 60 * 60_000;

let settings: typeof import("../app/(admin)/settings/actions");
let onboarding: typeof import("../app/onboarding/actions");
let Settings: typeof import("../app/(admin)/settings/page").default;
let Onboarding: typeof import("../app/onboarding/page").default;
before(async () => {
  await migrated();
  [settings, onboarding, { default: Settings }, { default: Onboarding }] = await Promise.all([import("../app/(admin)/settings/actions"), import("../app/onboarding/actions"), import("../app/(admin)/settings/page"), import("../app/onboarding/page")]);
});

let logged: string[] = [], mails: { to: string; subject: string; html: string; text: string }[] = [], mailWorks = true;
/** Two companies, each with its admin. Lin and Wei belong to none. */
beforeEach(async () => {
  mock.restoreAll();
  mailWorks = true; logged = []; mails = [];
  for (const k of ["error", "warn", "log", "info"] as const) mock.method(console, k, (...a: unknown[]) => { logged.push(format(...a)); });
  mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    if (!mailWorks) return Response.json({ statusCode: 403, name: "validation_error", message: "no" }, { status: 403 });
    mails.push(JSON.parse(String(init?.body)));
    return Response.json({ id: "1" });
  });
  await db.delete(orgs); await db.delete(users);
  await db.insert(users).values(["boss", "other", "lin", "wei"].map((id) => ({ id, email: `${id}@example.com` })));
  await db.insert(orgs).values([{ id: "a", name: "Kaiyue", slug: "a" }, { id: "b", name: "Other", slug: "b" }]);
  await db.insert(members).values([{ orgId: "a", userId: "boss", role: "admin" }, { orgId: "b", userId: "other", role: "admin" }]);
});

type Node = { type?: unknown; props?: Record<string, unknown> & { children?: unknown } };
const nodes = (node: unknown): Node[] => (Array.isArray(node) ? node.flatMap(nodes) : node && typeof node === "object" ? [node as Node, ...nodes((node as Node).props?.children)] : []);
const words = (node: unknown): string => (Array.isArray(node) ? node.map(words).join("") : typeof node === "string" || typeof node === "number" ? String(node) : node && typeof node === "object" ? words((node as Node).props?.children) : "");
const named = (n: Node) => (typeof n.type === "function" ? n.type.name : n.type);

/** What someone sees who opens a link of the join page: where they are sent on to, or the page's words and what it offers. */
async function opens(who: string, query: Record<string, string> | string, session?: string) {
  const at = typeof query === "string" ? { invite: query } : query;
  const { value, to } = await actAs(who, () => Onboarding({ searchParams: Promise.resolve(at) }), { cookies: { lang: "zh" }, session });
  const all = nodes(value);
  return { to: to && to.pathname + to.search, text: words(value), joins: all.some((n) => n.type === "input" && n.props?.name === "myName"), creates: all.some((n) => named(n) === "CompanyForm"), all };
}
const presses = async (who: string, token: string, myName = "") => { const { to } = await actAs(who, () => onboarding.joinTeam(form({ token, myName }))); return to && to.pathname + to.search; };
const isIn = async (who: string, org = "a") => (await db.select().from(members).where(and(eq(members.userId, who), eq(members.orgId, org)))).length === 1;
/** Opens the link and presses Join. True when that made them a member. */
async function joins(who: string, token: string) {
  const { joins: offered } = await opens(who, token);
  await presses(who, token);
  assert.equal(await isIn(who), offered, "the page and the button agree");
  return offered;
}
const sends = (email: string, role = "rep", who = "boss", org = "a") => actAs(who, () => settings.invite(org, form({ email, role })));
const rows = () => db.select().from(invites);
const only = async () => { const all = await rows(); assert.equal(all.length, 1); return all[0]; };
async function invited(email: string, role = "rep") { await sends(email, role); return only(); }
/** An invitation as it was after the migration: what was open then is for any address. */
const older = async (token: string, set: Partial<typeof invites.$inferInsert> = {}) => (await db.insert(invites).values({ orgId: "a", email: "lin@example.com", token, anyEmail: true, expiresAt: new Date(Date.now() + 14 * DAY), ...set }).returning())[0];
const resend = (id: string, who = "boss", org = "a") => actAs(who, () => settings.resendInvite(org, form({ inviteId: id })));
const withdraw = (id: string, who = "boss", org = "a") => actAs(who, () => settings.withdrawInvite(org, form({ inviteId: id })));

test("only the invited address can use a new invitation, however it is written", async () => {
  const { token } = await invited("  Lin@Example.com ");
  assert.equal(await joins("wei", token), false);
  assert.equal((await only()).acceptedAt, null, "it is still there for whom it was meant");
  await db.update(users).set({ email: "LIN@example.com" }).where(eq(users.id, "lin"));
  assert.equal(await joins("lin", token), true);
});

test("an address nobody confirmed is enough", async () => {
  const { token } = await invited("lin@example.com");
  assert.equal((await db.select().from(users).where(eq(users.id, "lin")))[0].emailVerified, null);
  assert.equal(await joins("lin", token), true);
});

test("a new invitation lasts seven days, to the second", async () => {
  const { checkInvite } = await import("./invites");
  const inv = await invited("lin@example.com"), ends = inv.expiresAt!.getTime(), lin = { email: "lin@example.com", member: false };
  assert.ok(Math.abs(ends - Date.now() - 7 * DAY) < 60_000);
  assert.deepEqual([-1000, 0].map((ms) => checkInvite(inv, lin, new Date(ends + ms))), ["ok", "expired"]);
  const endsIn = (ms: number) => db.update(invites).set({ expiresAt: new Date(Date.now() + ms) });
  await endsIn(-1000);
  assert.equal(await joins("lin", inv.token), false);
  await endsIn(60_000);
  assert.equal(await joins("lin", inv.token), true);
});

test("one without an end counts fourteen days from when it was made, and asks for the address", async () => {
  const row = (token: string, days: number) => ({ orgId: "a", email: "lin@example.com", token, createdAt: new Date(Date.now() - days * DAY) });
  await db.insert(invites).values([row("late", 14.01), row("early", 13.99)]);
  assert.equal(await joins("lin", "late"), false);
  assert.equal(await joins("wei", "early"), false);
  assert.equal(await joins("lin", "early"), true);
});

test("one from before the change works with any address, until its fourteen days are over", async () => {
  await older("open"); await older("over", { expiresAt: new Date(Date.now() - 1000) });
  assert.equal(await joins("lin", "over"), false);
  assert.equal(await joins("wei", "open"), true);
});

test("sent again, one from before the change is a new one: seven days, a new link, the address counts", async () => {
  const old = await older("open", { expiresAt: new Date(Date.now() - DAY) });
  await resend(old.id);
  const now = await only();
  assert.equal(now.id, old.id);
  assert.notEqual(now.token, "open");
  assert.ok(Math.abs(now.expiresAt!.getTime() - Date.now() - 7 * DAY) < 60_000);
  assert.deepEqual(mails.map((m) => [m.to, m.text.includes(now.token)]), [["lin@example.com", true]]);
  assert.equal(await joins("lin", "open"), false, "the old link");
  assert.equal(await joins("wei", now.token), false, "another address");
  assert.equal(await joins("lin", now.token), true);
});

test("withdrawn, its link lets nobody in", async () => {
  const { id, token } = await invited("lin@example.com");
  const { to } = await withdraw(id);
  assert.equal(to?.pathname, "/settings");
  assert.deepEqual(await rows(), []);
  assert.equal(await joins("lin", token), false);
});

test("used, it is used: not sent again, not withdrawn, not used by another", async () => {
  const { id, token } = await older("open");
  assert.equal(await joins("lin", token), true);
  for (const act of [resend, withdraw]) assert.match((await act(id)).to!.search, /error=/);
  const row = await only();
  assert.equal(row.token, "open"); assert.ok(row.acceptedAt);
  assert.equal(await joins("wei", token), false);
});

test("each reason has its words, and none of them leads to making a company", async () => {
  const mine = await invited("lin@example.com");
  await older("over", { expiresAt: new Date(0) }); await older("used", { acceptedAt: new Date() });
  const say = async (who: string, query: Parameters<typeof opens>[1]) => { const seen = await opens(who, query); assert.deepEqual([seen.to, seen.creates, seen.joins], [undefined, false, false]); return seen.text; };
  for (const gone of ["used", "never", ""]) assert.match(await say("lin", gone), /这个邀请用不了/, gone);
  assert.match(await say("lin", "over"), /这个邀请已经过期.*Kaiyue/);
  const other = await say("wei", mine.token);
  assert.match(other, /这个邀请是发给另一个邮箱的/);
  assert.ok(other.includes("l***@example.com") && other.includes("wei@example.com") && !other.includes("lin@example.com"), other);
  for (const token of ["used", "never", "over", mine.token, ""]) {
    const back = await presses("wei", token);
    assert.equal(back, `/onboarding?invite=${token}`, "pressing Join leads to the reason");
    assert.match((await opens("wei", token)).text, /换账号登录/);
  }
  assert.equal(await isIn("wei"), false);
  assert.equal((await opens("wei", {})).creates, true, "without an invitation the page is as it was");
});

test("changing accounts signs out and leads back to the invitation", async () => {
  const { token } = await invited("lin@example.com");
  const { to, session } = await actAs("wei", () => onboarding.changeAccount(form({ token })));
  assert.equal(to?.pathname, "/login");
  assert.equal(to?.searchParams.get("next"), `/onboarding?invite=${token}`);
  assert.equal(session, "");
});

test("someone who is not signed in signs in first and comes back", async () => {
  const { token } = await invited("lin@example.com");
  for (const { to } of [await opens("", token, ""), await opens("", "never", "")]) assert.match(to!, /^\/login\?next=%2Fonboarding%3Finvite%3D/);
});

test("a member is led into their company and leaves the invitation for whom it is meant", async () => {
  const { token } = await invited("lin@example.com");
  const seen = await opens("boss", token);
  assert.match(seen.text, /你已经是 Kaiyue 的成员/);
  assert.deepEqual([seen.creates, seen.joins], [false, false]);
  assert.equal(await presses("boss", token), "/home");
  assert.equal((await only()).acceptedAt, null);
  assert.equal(await joins("lin", token), true);
  assert.match((await opens("lin", token)).text, /你已经是 Kaiyue 的成员/, "the link in the mail, opened again");
  assert.equal(await presses("lin", token), "/home", "Join pressed twice");
});

test("a mail that is not sent leaves a link the admin can pass on, first time and again", async () => {
  mailWorks = false;
  const first = await sends("lin@example.com"), { id, token } = await only();
  const again = await resend(id), now = await only();
  for (const { to } of [first, again]) {
    assert.deepEqual([...to!.searchParams.entries()], [["saved", "invite-not-sent"], ["invite", id]]);
    assert.ok(!to!.href.includes(token) && !to!.href.includes(now.token));
  }
  const page = await sees("boss", { saved: "invite-not-sent", invite: id });
  assert.match(page.text, /邮件没有发出去/);
  assert.ok(page.text.includes(`http://localhost:3000/onboarding?invite=${now.token}`));
  assert.equal(await joins("lin", now.token), true);
});

async function sees(who: string, query: Record<string, string> = {}, tz = "Asia/Shanghai") {
  const { value } = await actAs(who, () => Settings({ searchParams: Promise.resolve(query) }), { cookies: { lang: "zh", tz } });
  const props = nodes(value).flatMap((n) => Object.values(n.props ?? {}).filter((v): v is string => typeof v === "string"));
  return { text: words(value), all: [words(value), ...props].join("\n") };
}

test("the settings page says which are open to anyone, until when, and shows no link from the address", async () => {
  const mine = await invited("lin@example.com");
  await older("open", { email: "old@example.com" }); await older("over", { email: "late@example.com", anyEmail: null, expiresAt: new Date(0) });
  const { text, all } = await sees("boss", { saved: "invite", link: "http://evil.example/x" });
  assert.equal(text.match(/拿到链接的人都能用/g)?.length, 1);
  assert.match(text, /old@example\.com[^@]*拿到链接的人都能用/);
  assert.match(text, /late@example\.com[^@]*已过期/);
  assert.ok(all.includes(mine.token) && all.includes("invite=open") && !all.includes("invite=over") && !all.includes("evil"));
});

test("the settings page gives the day it ends where the admin is, and says it is over from the very moment, also on that day", async () => {
  const at = Date.now(), minute = 60_000;
  await older("evening", { email: "evening@example.com", expiresAt: new Date("2099-01-01T20:00:00Z") });
  await older("just", { email: "just@example.com", expiresAt: new Date(at - 1) });
  await older("soon", { email: "soon@example.com", expiresAt: new Date(at + 10 * minute) });
  const inShanghai = (await sees("boss", {}, "Asia/Shanghai")).text, inNewYork = (await sees("boss", {}, "America/New_York")).text;
  assert.match(inShanghai, /evening@example\.com[^@]*1\/2 失效/);
  assert.match(inNewYork, /evening@example\.com[^@]*1\/1 失效/);
  assert.match(inShanghai, /just@example\.com[^@]*已过期/);
  assert.match(inShanghai, /soon@example\.com[^@]*失效/);
  assert.equal(inShanghai.match(/已过期/g)?.length, 1);
});

test("nobody but an admin of that company sees a link, sends it again or withdraws it", async () => {
  await db.insert(members).values({ orgId: "a", userId: "wei", role: "rep" });
  const { id, token } = await invited("lin@example.com");
  for (const [who, org] of [["other", "b"], ["other", "a"], ["wei", "a"]]) {
    await resend(id, who, org); await withdraw(id, who, org);
    assert.ok(!(await sees(who, { saved: "invite", invite: id })).all.includes(token), who);
  }
  assert.equal((await only()).token, token);
});

/** Everything Lin can have in a company beside the membership, made as if at the moment of leaving. */
const key = `wd_${"lin".padEnd(43, "0")}`;
async function belongings() {
  await db.insert(departments).values({ id: "sales", orgId: "a", name: "Sales" }).onConflictDoNothing();
  await db.insert(decks).values({ id: "deck", orgId: "a", ownerId: "boss", title: "T" }).onConflictDoNothing();
  await db.insert(departmentMembers).values({ departmentId: "sales", userId: "lin" });
  await db.insert(deckPermissions).values({ deckId: "deck", principalKind: "user", principalId: "lin", level: "edit" });
  await db.insert(notifyChannels).values({ orgId: "a", userId: "lin", type: "wecom", config: { webhook: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=x" } });
  await db.insert(apiTokens).values({ userId: "lin", orgId: "a", name: "t", hash: hashToken(key), prefix: "wd_" });
}
const kept = async () => [
  (await db.select().from(departmentMembers)).length, (await db.select().from(deckPermissions)).length, (await db.select().from(notifyChannels)).length,
  (await db.select().from(apiTokens).where(isNull(apiTokens.revokedAt))).length,
];

test("someone asked back starts from nothing, also with what was made while they were being removed", async () => {
  await belongings();
  await db.insert(apiTokens).values({ userId: "lin", orgId: "b", name: "other company", hash: "b", prefix: "wd_" });
  assert.deepEqual(await kept(), [1, 1, 1, 2]);
  const { token } = await invited("lin@example.com");
  assert.equal(await joins("lin", token), true);
  assert.deepEqual(await kept(), [0, 0, 0, 1], "only what belongs to the other company is left");
  assert.equal(await membershipForToken(`Bearer ${key}`), null);
});

test("a member who presses Join again keeps what they have", async () => {
  const { token } = await invited("lin@example.com");
  await joins("lin", token);
  await belongings();
  await presses("lin", token);
  assert.deepEqual(await kept(), [1, 1, 1, 1]);
});

test("removing a member withdraws the open invitations to their address in that company, and no others", async () => {
  const [m] = await db.insert(members).values({ orgId: "a", userId: "lin" }).returning();
  await older("theirs", { email: "Lin@example.com" }); await older("used", { acceptedAt: new Date() });
  await older("colleague", { email: "wei@example.com" }); await older("elsewhere", { orgId: "b" });
  await actAs("boss", () => settings.removeMember("a", form({ memberId: m.id })));
  assert.deepEqual((await rows()).map((r) => r.token).sort(), ["colleague", "elsewhere", "used"]);
  assert.equal(await joins("lin", "theirs"), false);
});

test("the mail says which address to use and how long the link lasts, and no date, which would be a day of some other time zone", async () => {
  const { token } = await invited("lin@example.com");
  const { html, text } = mails[0];
  assert.ok(text.includes(token));
  for (const body of [html, text]) {
    assert.ok(body.includes("要用收到这封邮件的邮箱登录或注册，才能加入。链接 7 天内有效。"), body);
    assert.doesNotMatch(body.replaceAll(token, ""), /\d{4}-\d\d-\d\d|为止|失效/);
  }
});

test("an invitation to a space that has no name yet speaks of Allpage, and one to a space with a name says it", async () => {
  await db.update(users).set({ name: "Lin Wei" }).where(eq(users.id, "boss"));
  const mailOf = async (name: string) => {
    await db.update(orgs).set({ name }).where(eq(orgs.id, "a"));
    await sends("lin@example.com");
    const { subject, html, text } = mails.pop()!;
    return [subject, html.match(/<h2[^>]*>([^<]*)</)![1], text.slice(0, text.indexOf("："))];
  };
  for (const none of ["Allpage 用户", "Allpage user", "WebDeck 用户", "WebDeck user"]) assert.deepEqual(await mailOf(none), ["Lin Wei 邀请你加入 Allpage", "加入 Allpage", "加入 Allpage"], none);
  assert.deepEqual(await mailOf("Kaiyue"), ["Lin Wei 邀请你加入 Kaiyue 的 Allpage", "加入 Kaiyue", "加入 Kaiyue"]);
});

test("the page of an invitation to a space that has no name yet speaks of Allpage and of the person who invited, and one to a space with a name says it", async () => {
  const mine = await invited("lin@example.com");
  await older("over", { expiresAt: new Date(0) });
  const answers = async (name: string, lang: "zh" | "en") => {
    await db.update(orgs).set({ name }).where(eq(orgs.id, "a"));
    const said: string[] = [];
    for (const [who, token] of [["lin", mine.token], ["boss", mine.token], ["wei", mine.token], ["lin", "over"]] as const) {
      const { value } = await actAs(who, () => Onboarding({ searchParams: Promise.resolve({ invite: token }) }), { cookies: { lang } });
      const all = nodes(value);
      said.push(words(all.find((n) => n.type === "h1")), words(all.find((n) => n.type === "p")));
    }
    const [join, , member, , , other, , expired] = said;
    return [join, member, other, expired];
  };
  const other = {
    zh: "邀请发给了 l***@example.com，你现在登录的是 wei@example.com。请换成受邀的邮箱登录；没有账号就用它注册。也可以请",
    en: "It was sent to l***@example.com, and you are signed in as wei@example.com. Sign in with the invited address, or register with it if it has no account yet. You can also ask",
  };
  for (const none of ["Allpage 用户", "Allpage user", "WebDeck 用户", "WebDeck user"]) {
    assert.deepEqual(await answers(none, "zh"), ["加入 Allpage", "你已经是成员了", `${other.zh}邀请你的人按你现在的邮箱重新邀请。`, "请联系邀请你的人，重新发一次邀请。"], none);
    assert.deepEqual(await answers(none, "en"), ["Join Allpage", "You're already a member", `${other.en} the person who invited you to send a new invitation to the address you use now.`, "Ask the person who invited you to send it again."], none);
  }
  assert.deepEqual(await answers("Kaiyue", "zh"), ["加入 Kaiyue", "你已经是 Kaiyue 的成员", `${other.zh} Kaiyue 的管理员按你现在的邮箱重新邀请。`, "请联系 Kaiyue 的管理员，重新发一次邀请。"]);
  assert.deepEqual(await answers("Kaiyue", "en"), ["Join Kaiyue", "You're already a member of Kaiyue", `${other.en} an admin of Kaiyue to invite the address you use now.`, "Ask an admin of Kaiyue to send it again."]);
});

test("a refusal is logged with its kind, and with no address or token", async () => {
  const { token } = await invited("lin@example.com");
  await opens("wei", token); await presses("wei", token);
  const lines = logged.filter((l) => l.includes("invite refused"));
  assert.equal(lines.length, 2);
  for (const l of lines) { assert.match(l, /"code":"other-email"/); assert.ok(!l.includes(token) && !/example\.com|lin|wei@/.test(l.replace(/"stack":\[.*?\]/, "")), l); }
  logged = [];
  await joins("lin", token);
  await opens("lin", token);
  assert.deepEqual(logged.filter((l) => l.includes("invite refused")), []);
});

test("every sentence is there in English too", async () => {
  const mine = await invited("lin@example.com");
  await older("over", { expiresAt: new Date(0) });
  for (const [who, token] of [["wei", "never"], ["wei", "over"], ["wei", mine.token], ["boss", mine.token]] as const) {
    const { value } = await actAs(who, () => Onboarding({ searchParams: Promise.resolve({ invite: token }) }), { cookies: { lang: "en" } });
    assert.doesNotMatch(words(value), /\p{Script=Han}/u);
  }
});

test("only the migration makes an invitation that is for any address", () => {
  const root = fileURLToPath(new URL("..", import.meta.url)), said: string[] = [];
  for (const dir of ["app", "components", "lib"]) for (const file of readdirSync(root + dir, { recursive: true, encoding: "utf8" })) {
    if (!/\.tsx?$/.test(file) || file.endsWith(".test.ts")) continue;
    for (const line of readFileSync(`${root}${dir}/${file}`, "utf8").split("\n")) if (/any_?email/i.test(line)) said.push(`${dir}/${file.replaceAll("\\", "/")}: ${line.trim()}`);
  }
  const written = said.filter((l) => /any_?email["']?\s*[:=](?!=)/i.test(l) && !/anyEmail: null\b/.test(l));
  assert.deepEqual(written.map((l) => l.split(":")[0]), ["lib/db/schema.ts"], "its column, and nothing that sets it");
  assert.deepEqual([...new Set(said.map((l) => l.split(":")[0]))].sort(), ["app/(admin)/settings/page.tsx", "lib/db/schema.ts", "lib/invites.ts"]);
});
