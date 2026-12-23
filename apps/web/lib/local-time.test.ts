// People of one company read the same pages in different countries, and each sees their own time.
import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before, mock } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { db } from "./db";
import { decks, departments, members, orgs, users } from "./db/schema";
import { DEFAULT_DOC_DEFAULTS } from "./slides/permissions-core";

process.env.TZ = "UTC"; // as the server has it
let getI18n: typeof import("./i18n/server").getI18n;
let preview: typeof import("../app/api/decks/[id]/preview/route").GET;
let reportOptions: typeof import("../app/(admin)/slides/actions").reportOptions;
let deckId: string;
before(async () => {
  await migrated();
  ({ getI18n } = await import("./i18n/server"));
  ({ GET: preview } = await import("../app/api/decks/[id]/preview/route"));
  ({ reportOptions } = await import("../app/(admin)/slides/actions"));
  await db.insert(users).values({ id: "a", email: "a@example.com", name: "Lin" });
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue", settings: { docDefaults: { ...DEFAULT_DOC_DEFAULTS, watermark: true } } });
  await db.insert(members).values({ orgId: "org", userId: "a", role: "admin" });
  await db.insert(departments).values({ orgId: "org", name: "Sales", cadence: "monthly" });
  [{ id: deckId }] = await db.insert(decks).values({ orgId: "org", ownerId: "a", kind: "slides", title: "Quote", lang: "en", theme: "vault", markdown: "# One\n" }).returning();
});

type Browser = { tz?: string; ip?: string; lang?: "en" | "zh" };
const from = ({ tz, ip, lang = "en" }: Browser) => ({ cookies: { lang, ...(tz === undefined ? {} : { tz }) }, headers: ip === undefined ? undefined : { "x-vercel-ip-timezone": ip } });
const shown = async (at: string, browser: Browser) => (await actAs("a", async () => (await getI18n()).fmtDate(at), from(browser))).value;

const SHANGHAI = { tz: "Asia/Shanghai" }, BERLIN = { tz: "Europe/Berlin" }, LOS_ANGELES = { tz: "America/Los_Angeles" };

test("one moment is each reader's own time, on their own day", async () => {
  const at = "2026-12-22T23:48:00Z";
  assert.equal(await shown(at, SHANGHAI), "23 Dec, 07:48");
  assert.equal(await shown(at, { ...SHANGHAI, lang: "zh" }), "12/23 07:48");
  assert.equal(await shown(at, BERLIN), "23 Dec, 00:48");
  assert.equal(await shown(at, LOS_ANGELES), "22 Dec, 15:48");
});

test("a time keeps the clock of its own day when summer time began or ended since", async () => {
  assert.equal(await shown("2026-03-29T00:59:00Z", BERLIN), "29 Mar, 01:59");
  assert.equal(await shown("2026-03-29T01:00:00Z", BERLIN), "29 Mar, 03:00");
  assert.equal(await shown("2026-10-25T00:30:00Z", BERLIN), "25 Oct, 02:30");
  assert.equal(await shown("2026-10-25T01:30:00Z", BERLIN), "25 Oct, 02:30");
  assert.equal(await shown("2026-03-08T09:59:00Z", LOS_ANGELES), "8 Mar, 01:59");
  assert.equal(await shown("2026-03-08T10:00:00Z", LOS_ANGELES), "8 Mar, 03:00");
  assert.equal(await shown("2026-03-29T01:00:00Z", SHANGHAI), "29 Mar, 09:00");
});

test("before the browser has said, the zone of its address counts, and after that the browser's", async () => {
  const at = "2026-12-22T23:48:00Z";
  assert.equal(await shown(at, { ip: "Asia/Shanghai" }), "23 Dec, 07:48");
  assert.equal(await shown(at, { ...BERLIN, ip: "Asia/Shanghai" }), "23 Dec, 00:48");
});

test("a zone that is none is passed over, and with no zone at all it is UTC", async () => {
  const at = "2026-12-22T23:48:00Z";
  for (const tz of ["", "undefined", "Etc/Unknown", "Mars/Olympus", "<script>", "x".repeat(4000)]) {
    assert.equal(await shown(at, { tz, ip: "Asia/Shanghai" }), "23 Dec, 07:48", tz);
    assert.equal(await shown(at, { tz, ip: tz }), "22 Dec, 23:48", tz);
  }
  assert.equal(await shown(at, {}), "22 Dec, 23:48");
});

const at = async <T>(now: string, run: () => Promise<T>) => {
  mock.timers.enable({ apis: ["Date"], now: new Date(now) });
  try { return await run(); } finally { mock.timers.reset(); }
};

test("the watermark has the day it is where the viewer is", async () => {
  const day = (browser: Browser) => at("2026-12-22T23:48:00Z", async () => {
    const { value } = await actAs("a", async () => (await preview(new NextRequest(`http://localhost:3000/api/decks/${deckId}/preview`), { params: Promise.resolve({ id: deckId }) })).text(), from(browser));
    return value!.match(/Lin · (\d{4}-\d\d-\d\d)/)?.[1];
  });
  assert.equal(await day(SHANGHAI), "2026-12-23");
  assert.equal(await day(BERLIN), "2026-12-23");
  assert.equal(await day(LOS_ANGELES), "2026-12-22");
  assert.equal(await day({ tz: "Mars/Olympus" }), "2026-12-22");
});

test("new slides are for the period it is where the person is", async () => {
  const period = (browser: Browser) => at("2026-11-30T23:30:00Z", async () => (await actAs("a", () => reportOptions("org"), from(browser))).value!.departments[0].period);
  assert.equal(await period(SHANGHAI), "2026-12");
  assert.equal(await period(LOS_ANGELES), "2026-11");
});
