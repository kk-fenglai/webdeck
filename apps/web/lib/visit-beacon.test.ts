// Who opened a public link, how long they read and what the sender is told, from the page a reader gets to the rows and
// the alerts. The page's own tracking script runs here and posts to the real routes, on a real database. The clock is
// made up, and so are the answers of the mail service and the robots: nothing is sent.
import "./test-session";
import { migrated } from "./db/test-db";
import test, { after, afterEach, before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { format } from "node:util";
import { asc, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { encode } from "next-auth/jwt";
import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { ResponseCookies } from "next/dist/server/web/spec-extension/cookies";
import { db } from "./db";
import { decks, events, members, notifications, notifyChannels, orgs, publications, users, visitors, visits } from "./db/schema";
import { publishDeck, revokePublication, type PublishSettings } from "./publish";

process.env.RESEND_API_KEY = "fake";
process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
delete process.env.RESEND_BASE_URL;

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const FULL = "一小时内已发了 60 条提醒，后面的暂时不发，过一阵会自动恢复。没发的请到「谁看了」里查看。";

let link: typeof import("../app/p/[slug]/route"), old: typeof import("../app/api/t/route");
let sent: { url: string; body: string }[] = [], printed: string[] = [];
before(async () => {
  await migrated();
  [link, old] = await Promise.all([import("../app/p/[slug]/route"), import("../app/api/t/route")]);
  // the database sets a timer by the made-up clock, hours long: this process does not wait for it
  const later = globalThis.setTimeout;
  globalThis.setTimeout = ((...a: Parameters<typeof later>) => { const t = later(...a); if ((a[1] ?? 0) > MINUTE) t.unref(); return t; }) as typeof later;
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
});
after(() => mock.timers.reset());
beforeEach(() => {
  // no test uses up another's allowance
  wait(HOUR);
  sent = []; printed = [];
  mock.method(globalThis, "fetch", async (url: unknown, init?: RequestInit) => { sent.push({ url: String(url), body: String(init?.body) }); return Response.json({ id: "1", errcode: 0 }); });
  for (const k of ["error", "warn", "log", "info", "debug"] as const) mock.method(console, k, (...a: unknown[]) => { printed.push(format(...a)); });
});
afterEach(() => mock.restoreAll());

const wait = (ms: number) => mock.timers.setTime(Date.now() + ms);
const subjects = () => sent.filter((s) => s.url.includes("resend")).map((s) => JSON.parse(s.body).subject.split(" · ")[0]);

/** Runs a route as Next does: with the request's cookies, and what it left for after the answer done. */
async function run(route: (req: NextRequest, ctx: never) => Promise<Response>, path: string, o: { slug?: string; body?: BodyInit; jar?: Record<string, string>; headers?: Record<string, string> } = {}) {
  const cookies = new ResponseCookies(new Headers());
  for (const [k, v] of Object.entries(o.jar ?? {})) cookies.set(k, v);
  const headers = new Headers({ host: "localhost:3000", "x-forwarded-proto": "http", cookie: Object.entries(o.jar ?? {}).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("; "), ...o.headers });
  const request = { type: "request", phase: "action", headers, cookies, mutableCookies: cookies, userspaceMutableCookies: cookies };
  const later: unknown[] = [];
  const work = { route: path, incrementalCache: {}, afterContext: { after: (task: unknown) => { later.push(typeof task === "function" ? task() : task); } } };
  const res = await workAsyncStorage.run(work as never, () => workUnitAsyncStorage.run(request as never, () =>
    route(new NextRequest(`http://localhost:3000${path}`, { method: o.body === undefined ? "GET" : "POST", headers, body: o.body }), { params: Promise.resolve({ slug: o.slug }) } as never)));
  await Promise.all(later);
  return res;
}

type Headers_ = Record<string, string>;
/** Posts one beacon to the address the page names. As in a browser, the gate's cookies (path /p/<slug>) go only below that path. */
async function post(url: string, body: string, jar: Record<string, string> = {}, headers: Headers_ = {}): Promise<number> {
  const slug = url.match(/^\/p\/([^/]+)\/visit$/)?.[1];
  if (!slug) return (await run(old.POST, url, { body, headers })).status;
  const { POST } = await import("../app/p/[slug]/visit/route");
  return (await run(POST as never, url, { slug, body, jar, headers })).status;
}

const HTML = "# One\n\nFirst part.\n\n---\n\n# Two\n\nSecond part.\n\n---\n\n# Three\n\nThird part.";
let company: { org: typeof orgs.$inferSelect; owner: typeof users.$inferSelect };
async function published(settings: PublishSettings = {}, kind: "slides" | "page" = "slides") {
  if (!company) {
    const [owner] = await db.insert(users).values({ email: "owner@example.com", name: "Lin" }).returning();
    const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: "kaiyue" }).returning();
    await db.insert(members).values({ orgId: org.id, userId: owner.id, role: "admin" });
    company = { org, owner };
  }
  const { org, owner } = company;
  let [deck] = await db.insert(decks).values({ orgId: org.id, ownerId: owner.id, kind, title: "Trail500", lang: "en", theme: "vault", markdown: kind === "slides" ? HTML : "" }).returning();
  if (kind === "page") {
    const { createPageVersion } = await import("./publish");
    await createPageVersion(deck, "<!doctype html><title>Trail500</title><body><h1>Trail500</h1></body>", owner.id, "", null);
    [deck] = await db.select().from(decks).where(eq(decks.id, deck.id));
  }
  const pub = await publishDeck(deck, org, owner.id, settings);
  return { deck, pub, slug: pub.slug };
}

let devices = 0;
/** A browser: its ID kept for this site, and its cookies. */
const browser = (headers: Headers_ = {}) => ({ store: {} as Record<string, string>, jar: {} as Record<string, string>, headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/130", "x-vercel-ip-country": "DE", "x-vercel-ip-city": "Berlin", "x-forwarded-for": `198.51.100.${++devices % 250}`, ...headers } });
type Browser = ReturnType<typeof browser>;

/** Fills in the link's gate, as its form does. */
async function pass(b: Browser, slug: string, fields: Record<string, string>) {
  const res = await run(link.POST as never, `/p/${slug}`, { slug, body: new URLSearchParams(fields), jar: b.jar, headers: b.headers });
  for (const c of (res as unknown as { cookies: { getAll(): { name: string; value: string }[] } }).cookies.getAll()) b.jar[c.name] = c.value;
}

/** Opens the link and runs its tracking script, with `hidden` in a tab the reader has not turned to. `sees` and the rest are what the framed content passes on. */
async function open(b: Browser, slug: string, { hidden = false } = {}) {
  const res = await run(link.GET as never, `/p/${slug}`, { slug, jar: b.jar, headers: b.headers });
  const html = await res.text();
  const code = html.replace(/ srcdoc="[^"]*"/, "").match(/<script data-webdeck-tracker>([\s\S]*?)<\/script>/)?.[1];
  const queue: { url: string; body: string }[] = [], on: Record<string, ((e: unknown) => void)[]> = {}, timers: { at: number; every?: number; fn: () => void }[] = [];
  const add = (type: string, fn: (e: unknown) => void) => { (on[type] ??= []).push(fn); };
  const fire = (type: string, detail?: unknown) => { for (const fn of on[type] ?? []) fn({ detail }); };
  const document = { referrer: "", hidden, documentElement: { lang: "en" }, addEventListener: add, getElementById: () => null };
  const window: Record<string, unknown> = { addEventListener: add };
  const statuses: number[] = [];
  let closing = false;
  const deliver = async () => { for (const q of queue.splice(0)) { page.beacons.push(q); statuses.push(await post(q.url, q.body, b.jar, b.headers)); } };
  const page = {
    status: res.status, html, statuses, beacons: [] as { url: string; body: string }[],
    /** Time passes with the page open: what is due is sent. */
    async wait(ms: number) {
      const end = Date.now() + ms;
      for (;;) {
        const next = timers.filter((t) => t.at <= end).sort((x, y) => x.at - y.at)[0];
        if (!next) break;
        if (next.at > Date.now()) mock.timers.setTime(next.at);
        if (next.every) next.at += next.every; else timers.splice(timers.indexOf(next), 1);
        next.fn();
        await deliver();
      }
      mock.timers.setTime(end);
    },
    async slide(n: number) { (window.webdeck as { index: number }).index = n; fire("webdeck:slidechange", { index: n - 1 }); },
    scroll: (p: number) => fire("webdeck:scroll", { p }),
    async click(track: string) { fire("webdeck:click", { track, url: "https://example.com/", href: "#", download: false }); await deliver(); },
    async hide() { document.hidden = true; fire("visibilitychange"); await deliver(); },
    async show() { document.hidden = false; fire("visibilitychange"); await deliver(); },
    /** As browsers do it: the page goes, and then it is hidden, unless it was already. A Blob it sends then can arrive empty. */
    async close() { closing = true; fire("pagehide"); if (!document.hidden) { document.hidden = true; fire("visibilitychange"); } timers.length = 0; await deliver(); },
  };
  if (code) {
    vm.runInNewContext(code, {
      window, document, location: { search: "", pathname: `/p/${slug}` }, URLSearchParams, screen: { width: 1, height: 1 }, Intl, crypto, console: { debug() {} },
      navigator: { language: "de-DE", sendBeacon: (url: string, data: string | { text: string }) => queue.push({ url, body: typeof data === "string" ? data : closing ? "" : data.text }) },
      Blob: class { text: string; constructor(parts: string[]) { this.text = parts[0]; } },
      localStorage: { getItem: (k: string) => b.store[k] ?? null, setItem: (k: string, v: string) => { b.store[k] = v; } },
      Date: { now: () => Date.now() }, clearTimeout: (t: never) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
      setTimeout: (fn: () => void, ms: number) => { const t = { at: Date.now() + ms, fn }; timers.push(t); return t; },
      // the check for a newer version is not part of this
      setInterval: (fn: () => void, ms: number) => { if (ms < 60_000) timers.push({ at: Date.now() + ms, every: ms, fn }); },
    });
    window.webdeck = { index: 1, mode: "web" };
    fire("webdeck:ready");
  }
  return page;
}

/** What is recorded of a link. */
async function recorded(publicationId: string) {
  const people = await db.select().from(visitors).where(eq(visitors.publicationId, publicationId)).orderBy(asc(visitors.firstSeenAt));
  const opens = await db.select().from(visits).where(eq(visits.publicationId, publicationId)).orderBy(asc(visits.startedAt));
  const what = await db.select().from(events).where(eq(events.publicationId, publicationId)).orderBy(asc(events.id));
  const alerts = await db.select().from(notifications).where(eq(notifications.publicationId, publicationId)).orderBy(asc(notifications.createdAt));
  return { people, opens, what, alerts };
}
const counts = async (id: string) => { const r = await recorded(id); return { people: r.people.length, opens: r.opens.length, events: r.what.length, alerts: sent.length }; };
const NOTHING = { people: 0, opens: 0, events: 0, alerts: 0 };

/** A beacon a page sent, with some of its fields changed by whoever sends it again. */
const altered = (body: string, change: Record<string, unknown>) => JSON.stringify({ ...JSON.parse(body), ...change });
const claims = (body: string) => JSON.parse(Buffer.from(JSON.parse(body).token.split(".")[0], "base64url").toString());

// ---------- what a reader does is recorded as before ----------

for (const kind of ["slides", "page"] as const) test(`${kind}: a visit, its reading time, scrolling, clicks and email are recorded once each, and so are the alerts`, async () => {
  const { pub, slug } = await published({ requireEmail: true }, kind);
  const b = browser();
  assert.equal((await open(b, slug)).status, 401);
  await pass(b, slug, { kind: "email", email: "Buyer@Example.com" });

  const p = await open(b, slug);
  assert.equal(p.status, 200);
  await p.wait(10_000);
  await p.slide(2);
  p.scroll(40);
  await p.wait(20_000);
  await p.click("whatsapp");
  await p.hide();
  await p.wait(5 * MINUTE);
  await p.show();
  await p.wait(5_000);
  await p.slide(3);
  p.scroll(90);
  await p.wait(1_000);
  await p.close();
  assert.deepEqual([...new Set(p.statuses)], [200]);

  let r = await recorded(pub.id);
  assert.deepEqual(r.people.map((v) => [v.email, v.visits, v.country, v.city, v.device, v.lang]), [["buyer@example.com", 1, "DE", "Berlin", "电脑 · Windows Chrome", "de-DE"]]);
  assert.deepEqual(r.opens.map((v) => [v.totalDwellMs, v.maxScroll, v.source, v.version, v.deckLang, v.country]), [[36_000, 90, "direct", 1, "en", "DE"]]);
  assert.deepEqual(r.what.map((e) => [e.type, e.slide, e.dwellMs, (e.payload as { a?: string } | null)?.a ?? null]), [
    ["open", null, null, null], ["enter", 1, null, null], ["leave", 1, 10_000, null], ["enter", 2, null, null], ["click", null, null, "whatsapp"],
    ["leave", 2, 20_000, null], ["enter", 2, null, null], ["leave", 2, 5_000, null], ["enter", 3, null, null], ["leave", 3, 1_000, null], ["close", null, null, null],
  ]);
  const what = kind === "page" ? "页面" : "幻灯片";
  assert.deepEqual(subjects(), [`有人首次打开了你的${what}`, "有人点击了「WhatsApp 聊天」"]);
  assert.match(sent[0].body, /buyer@example\.com/);

  // again within the hour: another visit, no alert. After it: an alert.
  for (const [gap, mails] of [[10 * MINUTE, 2], [2 * HOUR, 3]] as const) {
    wait(gap);
    const again = await open(b, slug);
    await again.wait(5_000);
    await again.close();
    assert.equal(subjects().length, mails);
  }
  assert.equal(subjects()[2], `有人再次打开了你的${what}`);
  r = await recorded(pub.id);
  assert.deepEqual(r.people.map((v) => v.visits), [3]);
  assert.deepEqual(r.opens.map((v) => v.totalDwellMs), [36_000, 5_000, 5_000]);
});

test("reading for eight hours, and coming back to the page three weeks later, all counts", async () => {
  const { pub, slug } = await published();
  const p = await open(browser(), slug);
  for (let i = 0; i < 96; i++) { await p.wait(5 * MINUTE); await p.slide(1 + (i + 1) % 3); }
  await p.hide();
  await p.wait(21 * DAY);
  await p.show();
  await p.wait(MINUTE);
  await p.close();
  const { opens, people } = await recorded(pub.id);
  assert.deepEqual(opens.map((v) => v.totalDwellMs), [8 * HOUR + MINUTE]);
  assert.deepEqual(people.map((v) => v.visits), [1]);
  assert.deepEqual([...new Set(p.statuses)], [200]);
});

test("a page left in the background and closed there hours later counts only the time it was read", async () => {
  const { pub, slug } = await published();
  const p = await open(browser(), slug);
  await p.wait(10_000);
  await p.hide();
  await p.wait(5 * HOUR);
  await p.close();
  const { opens, what } = await recorded(pub.id);
  assert.deepEqual(opens.map((v) => v.totalDwellMs), [10_000]);
  assert.deepEqual(what.filter((e) => e.type === "leave").map((e) => [e.slide, e.dwellMs]), [[1, 10_000]]);
});

test("a page opened in a background tab counts from when it is looked at, and not at all if it never is", async () => {
  const { pub, slug } = await published();
  const never = await open(browser(), slug, { hidden: true });
  await never.wait(HOUR);
  await never.close();
  const later = await open(browser(), slug, { hidden: true });
  await later.wait(HOUR);
  await later.show();
  await later.wait(10_000);
  await later.close();
  const { opens } = await recorded(pub.id);
  assert.deepEqual(opens.map((v) => v.totalDwellMs), [0, 10_000]);
});

test("slides that change while the page is hidden are not being read", async () => {
  const { pub, slug } = await published();
  const p = await open(browser(), slug), q = await open(browser(), slug);
  await p.wait(10_000);
  for (const page of [p, q]) { await page.hide(); await page.slide(2); }
  await p.wait(HOUR);
  await p.slide(3);
  await p.wait(HOUR);
  await p.show();
  await p.wait(5_000);
  await p.close();
  await q.close();
  const { opens, what } = await recorded(pub.id);
  assert.deepEqual(opens.map((v) => v.totalDwellMs), [15_000, 10_000]);
  assert.deepEqual(what.filter((e) => e.type === "leave" && e.visitId === opens[0].id).map((e) => [e.slide, e.dwellMs]), [[1, 10_000], [3, 5_000]]);
});

test("a member of the company who looks at the link is not counted", async () => {
  const { pub, slug } = await published();
  const b = browser();
  b.jar["authjs.session-token"] = await encode({ token: { sub: company.owner.id }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" });
  const p = await open(b, slug);
  await p.wait(MINUTE);
  await p.close();
  assert.equal(p.beacons.length, 0);
  assert.deepEqual(await counts(pub.id), NOTHING);
});

// ---------- only whoever opened the page ----------

test("sent without the page, a visit is not recorded", async () => {
  const seen = await published(), other = await published();
  const p = await open(browser(), seen.slug);
  await p.wait(5_000);
  sent = [];
  const [{ url, body }] = p.beacons;
  const status = await post(url.replace(seen.slug, other.slug), altered(body, { slug: other.slug, vid: "made-up", sid: "made-up" }));
  assert.ok(status >= 400);
  assert.ok(await post(url, altered(body, { token: undefined, sid: "made-up", vid: "made-up" })) >= 400);
  assert.deepEqual(await counts(other.pub.id), NOTHING);
  assert.equal((await counts(seen.pub.id)).people, 1);
});

test("one opening of the page is one visit of one device, whatever IDs are sent with it", async () => {
  const { pub, slug } = await published();
  const p = await open(browser(), slug);
  await p.wait(5_000);
  const [{ url, body }] = p.beacons;
  for (let i = 0; i < 20; i++) await post(url, altered(body, { vid: `device-${i}`, sid: `visit-${i}` }));
  await Promise.all(Array.from({ length: 10 }, (_, i) => post(url, altered(body, { vid: `at-once-${i}`, sid: `at-once-${i}` }))));
  assert.deepEqual(await counts(pub.id), { people: 1, opens: 1, events: 2, alerts: 1 });
});

test("sent at the same time by many devices, one opening is still one visit", async () => {
  const { pub, slug } = await published();
  const p = await open(browser(), slug);
  await p.wait(5_000);
  const [{ url, body }] = p.beacons;
  await db.delete(visitors).where(eq(visitors.publicationId, pub.id));
  sent = [];
  await Promise.all(Array.from({ length: 10 }, (_, i) => post(url, altered(body, { vid: `at-once-${i}`, sid: `at-once-${i}` }))));
  assert.deepEqual(await counts(pub.id), { people: 1, opens: 1, events: 2, alerts: 1 });
});

test("a visit to one link cannot be added to through another", async () => {
  const mine = await published(), other = await published();
  const p = await open(browser(), mine.slug), q = await open(browser(), other.slug);
  await p.wait(5_000);
  await q.wait(5_000);
  const before = await recorded(mine.pub.id);
  const read = [{ t: "leave", s: 1, d: HOUR, sc: 100, ts: Date.now() }];
  await post(q.beacons[0].url, altered(p.beacons[0].body, { slug: other.slug, ev: read }));
  assert.deepEqual(await recorded(mine.pub.id), before);
  assert.equal((await recorded(other.pub.id)).people.length, 1);
});

test("the email is the one the reader gave at the gate, never one the page's request names", async () => {
  const gated = await published({ requireEmail: true }), free = await published();
  const b = browser();
  await pass(b, gated.slug, { kind: "email", email: "buyer@example.com" });
  for (const [{ slug, pub }, who, email] of [[gated, b, "buyer@example.com"], [free, browser(), null]] as const) {
    const p = await open(who, slug);
    await p.wait(5_000);
    await post(p.beacons[0].url, altered(p.beacons[0].body, { em: "MARK", email: "MARK" }), who.jar);
    assert.deepEqual((await recorded(pub.id)).people.map((v) => v.email), [email]);
  }
});

test("a cookie that holds no email does not pass the email gate", async () => {
  const { slug } = await published({ requireEmail: true });
  const b = browser();
  b.jar[`wd_e_${slug}`] = "MARK words, no address";
  assert.equal((await open(b, slug)).status, 401);
});

for (const [name, first, close] of [
  ["expires", {}, (p) => db.update(publications).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(publications.id, p.pub.id))],
  ["is revoked", {}, (p) => revokePublication(p.deck.id)],
  ["gets another password", { password: "open sesame" }, (p) => db.update(publications).set({ passwordHash: "00$00" }).where(eq(publications.id, p.pub.id))],
  ["starts asking for an email", {}, (p) => db.update(publications).set({ requireEmail: true }).where(eq(publications.id, p.pub.id))],
] as [string, PublishSettings, (p: Awaited<ReturnType<typeof published>>) => Promise<unknown>][]) test(`a link that ${name} records nothing more, and keeps what it had`, async () => {
  const link = await published(first);
  const b = browser();
  if (first.password) await pass(b, link.slug, { kind: "password", password: first.password });
  const p = await open(b, link.slug);
  await p.wait(5_000);
  const before = await recorded(link.pub.id);
  assert.equal(before.opens.length, 1);
  await close(link).catch((e) => { if (!/static generation store/.test(String(e))) throw e; });
  await p.click("whatsapp");
  await p.close();
  assert.deepEqual(await recorded(link.pub.id), before);
});

test("the page's pass names the link, the visit and when it ends, and nothing about the gate", async () => {
  const { pub, slug } = await published({ password: "open sesame", requireEmail: true });
  const b = browser();
  await pass(b, slug, { kind: "password", password: "open sesame" });
  await pass(b, slug, { kind: "email", email: "buyer@example.com" });
  const p = await open(b, slug);
  await p.wait(5_000);
  const claim = claims(p.beacons[0].body);
  assert.deepEqual(Object.keys(claim).sort(), ["exp", "p", "pub", "sid"]);
  assert.equal(claim.pub, pub.id);
  for (const secret of ["buyer@example.com", "open sesame", b.jar[`wd_g_${slug}`]]) assert.ok(secret && !p.html.includes(secret) && !p.beacons[0].body.includes(secret));
});

test("a pass that has ended, was changed or belongs to another link records nothing", async () => {
  const { pub, slug } = await published(), other = await published();
  const p = await open(browser(), slug), q = await open(browser(), other.slug);
  await q.wait(5_000);
  const { url, body } = q.beacons[0], { token } = JSON.parse(body) as { token: string };
  const here = url.replace(other.slug, slug), swapped = `${Buffer.from(JSON.stringify({ ...claims(body), pub: pub.id })).toString("base64url")}.${token.split(".")[1]}`;
  const unused = (await open(browser(), other.slug)).html.match(/"visit":"([^"]+)"/)![1];
  for (const t of [token, unused, swapped, token.slice(0, -2) + "AA", "", null, 5, {}]) assert.ok(await post(here, altered(body, { token: t })) >= 400, String(t));
  assert.deepEqual(await counts(pub.id), { ...NOTHING, alerts: sent.length });

  wait(31 * DAY);
  const before = await recorded(other.pub.id);
  assert.ok(await post(url, body) >= 400);
  assert.deepEqual(await recorded(other.pub.id), before);
  await p.close();
});

// ---------- how much, and how many alerts ----------

test("two hundred people behind one address who open a link together are all counted; a flood from it stops there, on that link only", async () => {
  const busy = await published(), other = await published();
  const office = { "x-forwarded-for": "203.0.113.77" };
  const first = browser(office), reading = await open(first, busy.slug);
  await reading.wait(5_000);
  const visit = async (slug: string, headers: Headers_) => { const p = await open(browser(headers), slug); await p.close(); return p; };
  for (let i = 1; i < 200; i++) assert.deepEqual((await visit(busy.slug, office)).statuses, [200], `person ${i + 1}`);
  const refused = await visit(busy.slug, office);
  assert.equal(refused.status, 200, "the page itself is served");
  assert.deepEqual(refused.statuses, [429]);
  assert.equal((await counts(busy.pub.id)).opens, 200);

  assert.deepEqual((await visit(other.slug, office)).statuses, [200], "another link");
  assert.deepEqual((await visit(busy.slug, { "x-forwarded-for": "203.0.113.78" })).statuses, [200], "another address");
  await reading.click("quote_form");
  assert.equal(reading.statuses.at(-1), 200, "whoever is reading already");
  await reading.wait(10 * MINUTE);
  assert.deepEqual((await visit(busy.slug, office)).statuses, [200], "ten minutes later");
});

test("one opening cannot send without end", async () => {
  const { pub, slug } = await published();
  const p = await open(browser(), slug);
  await p.wait(5_000);
  const [{ url, body }] = p.beacons;
  for (let i = 0; i < 100; i++) await post(url, body);
  assert.ok((await recorded(pub.id)).what.length <= 60 * 2);
});

test("a button pressed again and again in one visit is one alert, and every press is recorded", async () => {
  const { pub, slug } = await published();
  const p = await open(browser(), slug);
  await p.wait(5_000);
  for (let i = 0; i < 5; i++) await p.click("whatsapp");
  await p.click("book_call");
  const { url, body } = p.beacons[0];
  await post(url, altered(body, { ev: Array.from({ length: 100 }, () => ({ t: "click", a: "pdf", ts: Date.now() })) }));
  assert.deepEqual(subjects(), ["有人首次打开了你的幻灯片", "有人点击了「WhatsApp 聊天」", "有人点击了「预约通话」", "有人点击了「下载 PDF」"]);
  assert.equal((await recorded(pub.id)).what.filter((e) => e.type === "click").length, 106);
});

test("a link sends sixty alerts of openings and sixty of clicks in an hour, each to every channel; the last says so, and every visit is recorded", async () => {
  const { pub, slug, deck } = await published();
  const robots = await db.insert(notifyChannels).values([
    { orgId: company.org.id, type: "wecom", config: { webhook: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=1" } },
    { orgId: company.org.id, type: "dingtalk", config: { webhook: "https://oapi.dingtalk.com/robot/send?access_token=1" } },
  ]).returning();
  const to = (host: string, what: string) => sent.filter((s) => s.url.includes(host) && s.body.includes(what)).map((s) => s.body);
  try {
    // half of them at the same moment
    const many = async () => { const p = await open(browser(), slug); await p.click("whatsapp"); return p; };
    for (let i = 0; i < 35; i++) await many();
    await Promise.all(Array.from({ length: 35 }, many));
    for (const host of ["resend", "weixin", "dingtalk"]) for (const what of ["首次打开", "点击了"]) {
      const got = to(host, what);
      assert.equal(got.length, 60, `${host} ${what}`);
      assert.equal(got.filter((m) => m.includes(FULL)).length, 1, `${host} ${what}: one of them is the last`);
    }
    wait(MINUTE);
    await many();
    const { opens, people, alerts } = await recorded(pub.id);
    assert.deepEqual([opens.length, people.length], [71, 71]);
    assert.deepEqual(alerts.filter((a) => a.status === "skipped").map((a) => [a.error, a.channel]), Array.from({ length: 22 }, () => ["too-many", "-"]));
    assert.deepEqual([...new Set(alerts.filter((a) => a.status !== "skipped").map((a) => a.status))], ["sent"]);

    const { renderToStaticMarkup } = await import("react-dom/server");
    const { AnalyticsPanel } = await import("../app/(studio)/slides/[id]/analytics-panel");
    const cookies = new ResponseCookies(new Headers());
    const request = { type: "request", phase: "action", headers: new Headers({ "accept-language": "zh-CN" }), cookies, mutableCookies: cookies, userspaceMutableCookies: cookies };
    const shown = await workAsyncStorage.run({ route: "/slides", incrementalCache: {} } as never, () => workUnitAsyncStorage.run(request as never, async () => renderToStaticMarkup(await AnalyticsPanel({ deck, pub, slideTitles: [] }))));
    assert.match(shown, /一小时内提醒太多，没有发送/);
    assert.doesNotMatch(shown, /已合并/);

    sent = [];
    wait(HOUR + MINUTE);
    await many();
    assert.equal(sent.length, 6, "an hour later alerts go out again");
  } finally { for (const r of robots) await db.delete(notifyChannels).where(eq(notifyChannels.id, r.id)); }
});

test("a reader's IP address gets into no table, no log and no answer", async () => {
  const { pub, slug } = await published();
  const from = { "x-forwarded-for": "203.0.113.99, 10.0.0.1", "x-real-ip": "203.0.113.99" };
  const p = await open(browser(from), slug);
  await p.wait(5_000);
  await p.click("whatsapp");
  assert.ok((await recorded(pub.id)).alerts.length === 2);
  // and when saving goes wrong
  const broken = altered(p.beacons[0].body, { ev: [{ t: "leave", s: 1e12, d: 1, ts: Date.now() }] });
  const thrown = await post(p.beacons[0].url, broken, {}, from).then(String, (e) => format(e) + format(e?.cause));
  const rows = await Promise.all([visitors, visits, events, notifications].map((t) => db.select().from(t)));
  assert.doesNotMatch(JSON.stringify(rows) + printed.join("\n") + thrown + p.html + sent.map((s) => s.body).join(), /203\.0\.113\.99/);
});

test("a visit through our own proxy is one from China without a city, any other is from where Vercel says, and neither secret nor address is kept", async () => {
  process.env.PROXY_SECRET = "made-up-for-this-test";
  try {
    const place = { "x-forwarded-for": "192.0.2.1", "x-vercel-ip-country": "HK", "x-vercel-ip-city": "Hong%20Kong", "x-allpage-visitor": "203.0.113.99" };
    for (const [secret, country, city] of [["made-up-for-this-test", "CN", null], ["wrong", "HK", "Hong Kong"], [null, "HK", "Hong Kong"]] as const) {
      const { pub, slug } = await published();
      const p = await open(browser({ ...place, ...(secret ? { "x-allpage-proxy": secret } : {}) }), slug);
      await p.wait(5_000);
      await p.close();
      assert.deepEqual([...new Set(p.statuses)], [200]);
      const { people, opens } = await recorded(pub.id);
      assert.deepEqual([...people, ...opens].map((r) => [r.country, r.city]), [[country, city], [country, city]], String(secret));
      const rows = await Promise.all([visitors, visits, events, notifications].map((t) => db.select().from(t)));
      assert.doesNotMatch(JSON.stringify(rows) + printed.join("\n") + p.html + sent.map((s) => s.body).join(), /203\.0\.113\.99|made-up-for-this-test/);
    }
  } finally { delete process.env.PROXY_SECRET; }
});

// ---------- pages opened before the release ----------

test("a page opened before the release still adds to its own visit, and starts none", async () => {
  const { pub, slug } = await published();
  const p = await open(browser(), slug);
  await p.wait(5_000);
  const [visit] = (await recorded(pub.id)).opens, [person] = (await recorded(pub.id)).people;
  sent = [];
  const before = { slug, v: 1, vid: person.vid, sid: visit.id, src: "direct", lang: "de-DE", dl: "en", mode: "web" };
  const ev = [{ t: "leave", s: 1, d: 7_000, sc: 55, ts: Date.now() }, { t: "click", a: "whatsapp", h: "#", ts: Date.now() }];
  assert.equal(await post("/api/t", JSON.stringify({ ...before, em: "MARK", ev })), 200);
  let r = await recorded(pub.id);
  assert.deepEqual([r.opens[0].totalDwellMs, r.opens[0].maxScroll, r.people[0].email, r.people[0].visits], [7_000, 55, null, 1]);
  assert.deepEqual(subjects(), ["有人点击了「WhatsApp 聊天」"]);

  sent = [];
  const other = await published();
  for (const change of [{ sid: "made-up" }, { vid: "made-up" }, { vid: "made-up", sid: "made-up" }, { slug: other.slug }]) assert.ok(await post("/api/t", JSON.stringify({ ...before, ...change, ev })) >= 400);
  assert.deepEqual(await recorded(pub.id), r);
  assert.deepEqual(await counts(other.pub.id), NOTHING);

  await db.update(publications).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(publications.id, pub.id));
  r = await recorded(pub.id);
  assert.ok(await post("/api/t", JSON.stringify({ ...before, ev })) >= 400);
  assert.deepEqual(await recorded(pub.id), r);
});
