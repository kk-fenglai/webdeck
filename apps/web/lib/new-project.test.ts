// The window for a new project, used the way a person does: one form for both kinds, making real projects. The window is
// the real one in the tab of ./test-studio, where nothing is laid out.
import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import { openTab } from "./test-studio";
import test, { before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { unstable_getResponseFromNextConfig as answerOf } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { NewProjectButton, NewProjectDialog } from "@/components/shell/new-project";
import nextConfig from "../next.config";
import { proxy } from "../proxy";
import { db } from "./db";
import { decks, departments, members, orgs, users } from "./db/schema";
import { PATH_HEADER, safeNext } from "./next-path";
import { requireMembership } from "./tenant";

type El = { tagName: string; textContent: string; parentNode: El | null; props: Record<string, unknown>; all: () => El[]; getAttribute: (name: string) => string | null };

let user: string, company: string, alone: string, sales: string, moved: string | null;
before(async () => {
  // asked before there is a tab: with a window around, Next takes the address of that for its own
  moved = (await answerOf({ url: "http://localhost:3000/pages/new", nextConfig })).headers.get("location");
  await migrated();
  [{ id: user }] = await db.insert(users).values({ email: "a@example.com" }).returning();
  [{ id: company }, { id: alone }] = await db.insert(orgs).values([{ name: "Sample", slug: "sample" }, { name: "Ann", slug: "ann" }]).returning();
  await db.insert(members).values([company, alone].map((orgId) => ({ orgId, userId: user, role: "admin" as const })));
});
beforeEach(async () => {
  await db.delete(decks);
  await db.delete(departments);
  [{ id: sales }] = await db.insert(departments).values({ orgId: company, name: "Sales" }).returning();
});

const made = () => db.select({ kind: decks.kind, title: decks.title, departmentId: decks.departmentId, period: decks.period }).from(decks);

/** A tab with the button and the window it opens. */
async function site({ space = company, search = "" } = {}) {
  let root!: El;
  const went: string[] = [];
  const signedIn = (run: () => Promise<unknown>) => actAs(user, async () => { await run(); });
  let tab!: Awaited<ReturnType<typeof openTab>>;
  await signedIn(async () => {
    tab = await openTab("slides", {}, { search, screen: async () => createElement("div", { ref: (el: unknown) => { if (el) root = el as El; } },
      createElement(NewProjectButton, null, "New"), createElement(NewProjectDialog, { space })) });
  });
  tab.router.push = (href) => void went.push(href);
  const hidden = (n: El | null): boolean => !!n && (/\binvisible\b/.test(String(n.props.className ?? "")) || hidden(n.parentNode));
  /** What can be seen: a part that only keeps its place is not. */
  const seen = () => root.all().filter((n) => !hidden(n));
  const find = (what: string, is: (n: El) => boolean) => seen().find(is) ?? assert.fail(`${what} is not on the screen`);
  const field = (name: string) => find(name, (n) => n.tagName === "LABEL" && n.textContent.startsWith(name)).all().find((n) => n.tagName === "INPUT" || n.tagName === "SELECT")!;
  const kind = (name: string) => find(name, (n) => n.tagName === "BUTTON" && n.textContent === name && n.props["aria-pressed"] !== undefined);
  const submit = () => find("the form", (n) => n.tagName === "FORM").props.onSubmit as (e: object) => void;
  const once = (is: () => boolean) => tab.does(async () => { for (let i = 0; i < 100 && !is(); i++) await new Promise((r) => setTimeout(r, 10)); });
  return {
    tab, went, field, kind,
    does: (run: () => unknown) => signedIn(() => tab.does(run)),
    open: () => signedIn(async () => { await tab.press("New"); await once(() => space === alone || root.all().some((n) => n.tagName === "SELECT")); }),
    fill: (name: string, value: string) => tab.does(() => (field(name).props.onChange as (e: object) => void)({ target: { value } })),
    choose: (name: string) => tab.press(name),
    chosen: () => seen().filter((n) => n.props["aria-pressed"] === true).map((n) => n.textContent),
    has: (words: string) => seen().some((n) => n.textContent === words),
    link: (words: string) => find(words, (n) => n.tagName === "A" && n.textContent === words),
    ready: () => !find("the button that creates", (n) => n.tagName === "BUTTON" && n.props.type === "submit").props.disabled,
    /** Presses the button that creates, and waits for the answer. `offline`: the server cannot be reached. */
    create: async ({ offline = false } = {}) => {
      const run = async () => { const n = went.length; await tab.does(() => submit()({ preventDefault() {} })); await once(() => went.length > n || seen().some((e) => /note-warn/.test(String(e.props.className)))); };
      await (offline ? run() : signedIn(run));
    },
    /** What the button of a kind is described by, for people who hear the page. */
    describedAs: (name: string) => { const id = kind(name).props["aria-describedby"]; return id ? root.all().find((n) => n.props.id === id)?.textContent : undefined; },
    root: () => root,
  };
}

const SLIDES = "Best for presenting: lessons, reports, product pitches. Shown slide by slide, with PDF export.", PAGE = "Best for sending out to read: event pages, club pages, surveys. One long page that scrolls.", IMPORT = "Already have a finished page? Paste or upload it";

test("a free page is made in the same window, with the name and department typed before it was chosen", async () => {
  const s = await site();
  await s.open();
  await s.fill("Project name", "Spring fair");
  await s.fill("Department (optional)", sales);
  await s.choose("Free page");
  assert.equal(s.tab.window(), "New project", "the window stays");
  assert.deepEqual([s.field("Project name").props.value, s.field("Department (optional)").props.value], ["Spring fair", sales]);
  await s.create();
  assert.deepEqual(await made(), [{ kind: "page", title: "Spring fair", departmentId: sales, period: null }]);
  const [{ id }] = await db.select({ id: decks.id }).from(decks);
  assert.deepEqual(s.went, [`/pages/${id}`]);
});

test("slides are made as before, in a space with departments and in one without", async () => {
  const s = await site();
  await s.open();
  await s.fill("Project name", "Q3 sales");
  await s.fill("Department (optional)", sales);
  await s.fill("Period", "2026-Q3");
  await s.create();
  const [{ id }] = await db.select({ id: decks.id }).from(decks);
  assert.deepEqual([await made(), s.went], [[{ kind: "slides", title: "Q3 sales", departmentId: sales, period: "2026-Q3" }], [`/slides/${id}`]]);

  const own = await site({ space: alone });
  await own.open();
  assert.ok(!own.has("Department (optional)"));
  await own.choose("Free page");
  assert.ok(!own.ready(), "a name is needed");
  await own.fill("Project name", "Mine");
  await own.create();
  assert.deepEqual((await made()).filter((d) => d.title === "Mine"), [{ kind: "page", title: "Mine", departmentId: null, period: null }]);
});

test("the period is for slides only: a free page neither shows nor needs it, and it is still there on the way back", async () => {
  const s = await site();
  await s.open();
  await s.fill("Project name", "Q3 sales");
  await s.fill("Department (optional)", sales);
  await s.fill("Period", "2026-Q3");
  await s.choose("Free page");
  assert.throws(() => s.field("Period"), /not on the screen/);
  await s.choose("Slides");
  assert.equal(s.field("Period").props.value, "2026-Q3");
  await s.fill("Period", "");
  assert.ok(!s.ready(), "slides of a department need one");
  await s.choose("Free page");
  assert.ok(s.ready());
  assert.ok(s.root().all().filter((n) => n.tagName === "INPUT" && n.props.required && n.props.value === "").every((n) => n.props.disabled), "no empty field out of sight holds the form back");
});

test("the kind chosen is marked and says what it is in one sentence, on the screen and to people who hear the page", async () => {
  const s = await site();
  await s.open();
  assert.deepEqual([s.chosen(), s.has(SLIDES), s.has(PAGE), s.has(IMPORT)], [["Slides"], true, false, false]);
  await s.choose("Free page");
  assert.deepEqual([s.chosen(), s.has(SLIDES), s.has(PAGE), s.has(IMPORT)], [["Free page"], false, true, true]);
  assert.deepEqual([s.describedAs("Slides"), s.describedAs("Free page")], [SLIDES, PAGE]);
});

test("the way to a finished page leads there and closes the window", async () => {
  const s = await site();
  await s.open();
  await s.choose("Free page");
  assert.equal(s.link(IMPORT).props.href, "/pages/import");
  assert.match(String(s.link(IMPORT).props.className), /(^| )link( |$)/, "underlined: it stands right under plain words of the same grey");
  const click = s.link(IMPORT).props.onClick as (e: object) => void;
  await s.tab.does(() => click({ defaultPrevented: true, preventDefault() {}, currentTarget: s.link(IMPORT), nativeEvent: {} }));
  assert.equal(s.tab.window(), null);
});

for (const [name, kind] of [["Slides", "slides"], ["Free page", "page"]] as const) {
  test(`${name}: when it fails the window stays with all that was typed and says why, and the next press makes one`, async () => {
    const s = await site();
    await s.open();
    await s.choose(name);
    await s.fill("Project name", "Spring fair");
    await s.create({ offline: true });
    assert.ok(s.has("Couldn't create it. Please try again."));
    assert.deepEqual([s.tab.window(), s.chosen(), s.field("Project name").props.value, s.ready(), await made()], ["New project", [name], "Spring fair", true, []]);
    await s.create();
    await s.create(); // the studio is on its way; one more press
    assert.deepEqual([(await made()).map((d) => d.kind), s.went.length], [[kind], 1]);
  });
}

test("a department that is gone is named as the reason, and choosing another kind takes the notice away", async () => {
  const s = await site();
  await s.open();
  await s.choose("Free page");
  await s.fill("Project name", "Spring fair");
  await s.fill("Department (optional)", sales);
  await db.update(departments).set({ archivedAt: new Date() }).where(eq(departments.id, sales));
  await s.create();
  const notice = () => s.root().all().find((n) => /note-warn/.test(String(n.props.className)))?.textContent;
  assert.match(notice() ?? "", /department/i);
  assert.deepEqual([s.tab.window(), await made()], ["New project", []]);
  await s.choose("Slides");
  assert.equal(notice(), undefined);
});

test("the old address of the form opens the window with free page chosen, also after signing in", async () => {
  const to = new URL(moved ?? assert.fail("the old address leads nowhere"));
  assert.equal(to.pathname, "/home");
  const path = proxy(new NextRequest(to)).headers.get(`x-middleware-request-${PATH_HEADER}`)!;
  const signIn = (await actAs(user, requireMembership, { session: "", headers: { [PATH_HEADER]: path } })).to!;
  assert.equal(safeNext(signIn.searchParams.get("next")), to.pathname + to.search);

  const s = await site({ search: to.search });
  assert.deepEqual([s.tab.window(), s.chosen()], ["New project", ["Free page"]]);
});

test("an address can ask for either kind, says it once, and keeps the rest of itself", async () => {
  for (const [ask, chosen] of [["page", "Free page"], ["slides", "Slides"]]) {
    const s = await site({ search: `?view=mine&new=${ask}` });
    assert.deepEqual([s.tab.window(), s.chosen(), s.tab.search(), s.tab.entries()], ["New project", [chosen], "?view=mine", 1]);
    await s.does(() => s.tab.reload());
    assert.equal(s.tab.window(), null, "loading the page again does not bring it back");
  }
  const s = await site({ search: "?new=else" });
  assert.equal(s.tab.window(), null);
});

test("on a phone the two buttons stand one above the other, so that neither is pushed out of the window", async () => {
  const s = await site();
  await s.open();
  const cancel = s.root().all().find((n) => n.tagName === "BUTTON" && n.textContent === "Cancel")!;
  assert.match(String(cancel.parentNode!.props.className), /(^| )flex-col-reverse( |$)/);
});
