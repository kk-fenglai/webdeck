// Who hears of a visit once the project's owner has left the company, or has turned alerts by mail off, and what
// removing a member takes from them. The site's own actions run against a real database; nothing is sent, fetch is replaced.
import { actAs, form } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { isValidElement, type ReactElement } from "react";
import { eq, sql } from "drizzle-orm";
import { membershipForToken } from "./api-auth";
import { hashToken } from "./api-tokens";
import { db } from "./db";
import { apiTokens, deckPermissions, decks, deckVersions, departmentMembers, departments, members, notifications, notifyChannels, orgs, publications, users, visitors, visits } from "./db/schema";

process.env.RESEND_API_KEY = "fake";
process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
delete process.env.RESEND_BASE_URL;

const robot = (key: string) => `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=${key}`;
const token = (name: string) => `wd_${name.padEnd(43, "0")}`;

let settings: typeof import("../app/(admin)/settings/actions");
let Account: typeof import("../app/(admin)/settings/account/page").default;
let notifyVisit: typeof import("./notify").notifyVisit;
let enterSpace: typeof import("./tenant").enterSpace;
before(async () => {
  await migrated();
  [settings, { default: Account }, { notifyVisit }, { enterSpace }] = await Promise.all([import("../app/(admin)/settings/actions"), import("../app/(admin)/settings/account/page"), import("./notify"), import("./tenant")]);
});

/** Two companies, a and b. Lin owns a project in each and has the same things in both; the bosses are their admins. */
beforeEach(async () => {
  await db.execute(sql`truncate users, orgs, notifications cascade`);
  await db.insert(users).values(["lin", "boss", "boss2", "rep"].map((id) => ({ id, email: `${id}@example.com` })));
  for (const o of ["a", "b"]) {
    await db.insert(orgs).values({ id: o, name: o, slug: o });
    await db.insert(members).values([
      { id: `lin-${o}`, orgId: o, userId: "lin", role: "rep" }, { orgId: o, userId: "boss", role: "admin" },
      { orgId: o, userId: "boss2", role: "admin" }, { orgId: o, userId: "rep", role: "rep" },
    ]);
    await db.insert(decks).values([{ id: `deck-${o}`, orgId: o, ownerId: "lin", title: "Trail500" }, { id: `other-${o}`, orgId: o, ownerId: "rep", title: "Other" }]);
    await db.insert(deckVersions).values({ id: `ver-${o}`, deckId: `deck-${o}`, version: 1, markdown: "", html: "" });
    await db.insert(publications).values({ id: `pub-${o}`, deckId: `deck-${o}`, orgId: o, slug: o, versionId: `ver-${o}`, version: 1 });
    await db.insert(visitors).values({ id: `vr-${o}`, publicationId: `pub-${o}`, vid: "device" });
    await db.insert(visits).values({ id: `v-${o}`, visitorId: `vr-${o}`, publicationId: `pub-${o}` });
    await db.insert(departments).values([{ id: `sales-${o}`, orgId: o, name: "Sales" }, { id: `old-${o}`, orgId: o, name: "Old", archivedAt: new Date() }]);
    await db.insert(departmentMembers).values([`sales-${o}`, `old-${o}`].flatMap((departmentId) => ["lin", "rep"].map((userId) => ({ departmentId, userId }))));
    await db.insert(deckPermissions).values([
      { deckId: `other-${o}`, principalKind: "user", principalId: "lin", level: "edit" }, { deckId: `other-${o}`, principalKind: "user", principalId: "boss", level: "edit" },
      { deckId: `other-${o}`, principalKind: "department", principalId: `sales-${o}`, level: "view" },
    ]);
    await db.insert(apiTokens).values(["lin", "rep"].map((userId) => ({ userId, orgId: o, name: userId, hash: hashToken(token(`${userId}${o}`)), prefix: "wd_" })));
  }
});

let mails: { html: string; text: string }[] = [], posts: string[] = [];
/** What sending did: the mail addresses and the robots' keys it went to. */
async function told(org: string, kind: "first_open" | "repeat_open" | "click" = "first_open") {
  const to: string[] = [];
  mails = []; posts = [];
  const spy = mock.method(globalThis, "fetch", async (url: unknown, init?: RequestInit) => {
    if (String(url).includes("resend")) mails.push(JSON.parse(String(init?.body))); else posts.push(String(init?.body));
    to.push(String(url).includes("resend") ? [JSON.parse(String(init?.body)).to].flat().join() : new URL(String(url)).searchParams.get("key")!);
    return Response.json({ id: "1", errcode: 0 });
  });
  try { await notifyVisit({ publicationId: `pub-${org}`, visitId: `v-${org}`, visitorId: `vr-${org}`, kind }); } finally { spy.mock.restore(); }
  return to.sort();
}
const mailSwitch = (who: string, on: boolean, space = "a") => actAs(who, () => settings.toggleEmail(space, form(on ? { enabled: "on" } : {})));
const robots = (...list: [key: string, userId: string | null, more?: object][]) => db.insert(notifyChannels).values(list.map(([key, userId, more]) => ({ orgId: "a", userId, type: "wecom" as const, config: { webhook: robot(key) }, ...more })));
const remove = (memberId = "lin-a") => actAs("boss", () => settings.removeMember("a", form({ memberId })));
/** As it was before removing took anything but the membership. */
const left = () => db.delete(members).where(eq(members.id, "lin-a"));

/** What the account page shows the person of their mail switch in company a. */
async function shown(who: string): Promise<boolean> {
  const { value } = await actAs(who, async () => { await enterSpace(who, "a"); return Account({ searchParams: Promise.resolve({}) }); });
  const find = (n: unknown): ReactElement<{ defaultChecked: boolean }> | undefined => {
    if (Array.isArray(n)) { for (const x of n) { const f = find(x); if (f) return f; } return; }
    if (!isValidElement<{ name?: string; children?: unknown }>(n)) return;
    return n.props.name === "enabled" ? n as never : find(n.props.children);
  };
  return find(value)!.props.defaultChecked;
}

test("alerts by mail are on until they are turned off, and the page shows what is done", async () => {
  await robots(["mine", "lin"], ["all", null]);
  assert.deepEqual([await shown("lin"), await told("a")], [true, ["all", "lin@example.com", "mine"]]);
  await mailSwitch("lin", false);
  assert.deepEqual([await shown("lin"), await told("a")], [false, ["all", "mine"]], "robots still get it");
  assert.deepEqual([await shown("boss"), await told("b")], [true, ["lin@example.com"]], "nobody else's switch, and no other company's");
  await mailSwitch("lin", true);
  assert.deepEqual([await shown("lin"), await told("a")], [true, ["all", "lin@example.com", "mine"]]);
});

test("a switch stored twice by two clicks at once is still one switch", async () => {
  await db.insert(notifyChannels).values([true, false].map((enabled) => ({ orgId: "a", userId: "lin", type: "email" as const, enabled })));
  assert.deepEqual([await shown("lin"), await told("a")], [false, []]);
  await mailSwitch("lin", true);
  assert.deepEqual([await shown("lin"), await told("a")], [true, ["lin@example.com"]]);
});

test("a robot that is off gets nothing", async () => {
  await robots(["mine", "lin", { enabled: false }], ["all", null, { enabled: false }]);
  assert.deepEqual(await told("a"), ["lin@example.com"]);
  await left();
  assert.deepEqual(await told("a"), ["boss2@example.com", "boss@example.com"], "nor does it stand in for the admins' mail");
});

test("an owner who left hears nothing: the company's robot does", async () => {
  await robots(["mine", "lin"], ["all", null], ["bosses", "boss"]);
  await left();
  for (const kind of ["first_open", "repeat_open", "click"] as const) {
    await db.delete(notifications);
    assert.deepEqual(await told("a", kind), ["all"]);
  }
  assert.deepEqual(await told("b"), ["lin@example.com"], "in the other company they are still there");
});

test("with no robot of the company's, the admins get the mail of an owner who left, except those who turned it off", async () => {
  await robots(["mine", "lin"], ["bosses", "boss"]);
  await left();
  assert.deepEqual(await told("a"), ["boss2@example.com", "boss@example.com"]);
  await mailSwitch("boss", false);
  assert.deepEqual(await told("a"), ["boss2@example.com"]);
});

test("the mail to the admins says whose project it is and why they get it", async () => {
  await left();
  for (const [kind, name, html, text] of [
    ["slides", "Lin Wei", "这份幻灯片是 Lin Wei 做的", "这份幻灯片是 Lin Wei 做的"],
    ["page", "Lin Wei", "这个页面是 Lin Wei 做的", "这个页面是 Lin Wei 做的"],
    ["slides", null, "这份幻灯片是 lin@example.com 做的", "这份幻灯片是 lin@example.com 做的"],
    ["page", " ", "这个页面是 lin@example.com 做的", "这个页面是 lin@example.com 做的"],
    ["slides", "<b>Lin</b>\nWei", "这份幻灯片是 &lt;b&gt;Lin&lt;/b&gt;", "这份幻灯片是 <b>Lin</b> Wei 做的"],
  ] as const) {
    await db.update(decks).set({ kind }).where(eq(decks.id, "deck-a"));
    await db.update(users).set({ name }).where(eq(users.id, "lin"));
    assert.deepEqual(await told("a"), ["boss2@example.com", "boss@example.com"]);
    for (const m of mails) {
      assert.ok(m.html.includes(html), m.html);
      assert.ok(m.html.includes("，这位同事已不在公司，所以提醒发给管理员。</p>"), m.html);
      assert.ok(m.text.split("\n").includes(`${text}，这位同事已不在公司，所以提醒发给管理员。`), m.text);
    }
  }
});

test("nobody else is told that a colleague left", async () => {
  const quiet = () => { for (const body of [...mails.flatMap((m) => [m.html, m.text]), ...posts]) assert.doesNotMatch(body, /已不在公司/); };
  await robots(["mine", "lin"], ["all", null]);
  assert.deepEqual(await told("a"), ["all", "lin@example.com", "mine"]); quiet();
  await left();
  assert.deepEqual(await told("a"), ["all"]); quiet();
  await db.delete(notifyChannels);
  await db.update(decks).set({ ownerId: "boss" }).where(eq(decks.id, "deck-a"));
  assert.deepEqual(await told("a"), ["boss@example.com"], "an admin's own project"); quiet();
});

test("a company robot nothing can be sent to leaves the mail to the admins", async () => {
  await db.insert(notifyChannels).values({ orgId: "a", type: "wecom", config: { webhook: "https://robot.example.com/x" } });
  await left();
  assert.deepEqual(await told("a"), ["boss2@example.com", "boss@example.com"]);
});

test("an alert with nobody to go to leaves no record and uses up none of the hour's", async () => {
  await mailSwitch("lin", false);
  assert.deepEqual([await told("a"), await told("a", "click"), await told("a", "repeat_open")], [[], [], []]);
  await left();
  await mailSwitch("boss", false); await mailSwitch("boss2", false);
  assert.deepEqual(await told("a"), []);
  assert.deepEqual(await db.select().from(notifications), []);
});

test("someone who turned mail off gets none either when they are removed while an alert looks up who to tell", async () => {
  await robots(["mine", "lin"]);
  await mailSwitch("lin", false);
  const select = db.select.bind(db) as (...fields: unknown[]) => { from: (table: unknown) => unknown };
  let removed = false;
  // the company's channels are read a moment later than asked for, and the removal is done by then
  const spy = mock.method(db, "select", (...fields: unknown[]) => {
    const query = select(...fields), from = query.from.bind(query);
    query.from = (table) => {
      const rows = from(table) as { where: (w: unknown) => PromiseLike<unknown> };
      if (table !== notifyChannels || removed) return rows;
      removed = true;
      return { where: async (w: unknown) => { await remove(); return rows.where(w); } };
    };
    return query;
  });
  try { assert.deepEqual(await told("a"), ["boss2@example.com", "boss@example.com"]); } finally { spy.mock.restore(); }
  assert.ok(removed);
});

/** All that a person has in a company, by its table. */
const TABLES = { members, api_tokens: apiTokens, department_members: departmentMembers, deck_permissions: deckPermissions, notify_channels: notifyChannels, decks } as const;
const all = async (): Promise<Record<string, string[]>> => Object.fromEntries(await Promise.all(Object.entries(TABLES).map(async ([name, t]) => [name, (await db.select().from(t as typeof members)).map((r) => JSON.stringify(r)).sort()])));
async function channels() {
  await robots(["mine", "lin"], ["all", null], ["reps", "rep"]);
  await db.insert(notifyChannels).values([{ orgId: "b", userId: "lin", type: "wecom", config: { webhook: robot("mine-b") } }, { orgId: "a", userId: "lin", type: "email", enabled: false }, { orgId: "b", userId: "lin", type: "email", enabled: false }]);
}

test("removing a member takes their tokens, departments, grants and own alerts in that company, and nothing else", async () => {
  await channels();
  const was = await all();
  assert.equal((await remove()).to?.pathname, "/settings");
  const now = await all(), gone = (t: string) => was[t].filter((r) => !now[t].includes(r)).map((r) => JSON.parse(r));
  assert.deepEqual(gone("members").map((r) => r.id), ["lin-a"]);
  assert.deepEqual(gone("department_members").map((r) => [r.departmentId, r.userId]).sort(), [["old-a", "lin"], ["sales-a", "lin"]]);
  assert.deepEqual(gone("deck_permissions").map((r) => [r.deckId, r.principalId]), [["other-a", "lin"]]);
  assert.deepEqual(gone("notify_channels").map((r) => [r.orgId, r.userId, r.type]).sort(), [["a", "lin", "email"], ["a", "lin", "wecom"]]);
  assert.deepEqual(gone("api_tokens").map((r) => [r.orgId, r.userId]), [["a", "lin"]], "no longer as it was: revoked");
  assert.deepEqual(gone("decks"), [], "the project stays theirs");

  await db.insert(members).values({ orgId: "a", userId: "lin", role: "rep" });
  const works = async (t: string) => Boolean(await membershipForToken(`Bearer ${token(t)}`));
  assert.deepEqual([await works("lina"), await works("linb"), await works("repa")], [false, true, true], "asked back, the old token stays revoked");
  assert.deepEqual(await told("b"), ["mine-b"]);
});

test("a token revoked earlier keeps its time, and a member of another company is not removed", async () => {
  const at = new Date("2026-01-01T00:00:00Z");
  await db.insert(apiTokens).values({ userId: "lin", orgId: "a", name: "old", hash: "old", prefix: "wd_", revokedAt: at });
  const was = await all();
  await remove("lin-b");
  assert.deepEqual(await all(), was);
  await remove();
  assert.deepEqual((await db.select().from(apiTokens).where(eq(apiTokens.name, "old")))[0].revokedAt, at);
});

test("a removal that fails on the way changes nothing", async () => {
  await channels();
  const was = await all();
  await db.execute(sql`create function refuse() returns trigger language plpgsql as $$ begin raise exception 'refused'; end $$`);
  for (const [table, on] of [["members", "delete"], ["api_tokens", "update"], ["department_members", "delete"], ["deck_permissions", "delete"], ["notify_channels", "delete"]]) {
    await db.execute(sql.raw(`create trigger refuse before ${on} on ${table} for each row execute function refuse()`));
    try { await assert.rejects(remove(), table); } finally { await db.execute(sql.raw(`drop trigger refuse on ${table}`)); }
    assert.deepEqual(await all(), was, table);
  }
});
