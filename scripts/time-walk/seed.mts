// Temporary: the made-up company the walk of fix/local-time looks at, and what its times must read in each zone.
import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import {
  apiTokens, deckTranslations, deckValues, deckVersions, decks, departments, invites, knowledgeFiles, members, notifications,
  orgs, pageResponses, publications, users, visitors, visits,
} from "../../apps/web/lib/db/schema";
import { translate } from "../../apps/web/lib/i18n/core";
import { hashUserPassword } from "../../apps/web/lib/password";
import { draftForReaders } from "../../apps/web/lib/publish";
import { DEFAULT_DOC_DEFAULTS } from "../../apps/web/lib/slides/permissions-core";

export const PASSWORD = "walk-only-1234", NAME = "Lin Wei";
export type Lang = "en" | "zh";

/** Hours ahead of UTC in December and January, written down here so that the site's own reckoning is not what it is checked against. */
export const AHEAD = { UTC: 0, "Asia/Shanghai": 8, "Europe/Berlin": 1, "America/Los_Angeles": -8, "Pacific/Kiritimati": 14, "Pacific/Pago_Pago": -11 } as const;
export type Zone = keyof typeof AHEAD;

/** Every time in the made-up data is in this hour, each in a minute of its own, so a page that shows a wrong one shows which. */
const at = (minute: number) => new Date(Date.UTC(2026, 11, 22, 23, minute));
export const M = {
  slides: 48, page: 47, visit: 41, firstVisit: 11, visitor: 42, alert: 43, published: 21, republished: 22, translated: 23, version1: 31, version2: 32, edited: 33,
  file: 51, invited: 52, mailExpires: 53, token: 54, tokenUsed: 55, pageVisit: 12, answer: 13, pagePublished: 24, pageRepublished: 25, pageVersion: 34,
} as const;

/** How a minute of that hour reads somewhere: "23 Dec, 07:48" in Shanghai. */
export function reads(zone: Zone, minute: number, lang: Lang, withTime = true): string {
  const d = new Date(at(minute).getTime() + AHEAD[zone] * 3_600_000), two = (n: number) => String(n).padStart(2, "0");
  const day = lang === "en" ? `${d.getUTCDate()} Dec` : `12/${d.getUTCDate()}`;
  return withTime ? `${day}${lang === "en" ? "," : ""} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}` : day;
}
/** Any time of the made-up data as the server's own zone has it. */
export const SERVERS_TIME = /22 Dec, 23:|12\/22 23:/i;
/** "2026-12-23": today somewhere. */
export const dayIn = (zone: Zone, now = Date.now()) => new Date(now + AHEAD[zone] * 3_600_000).toISOString().slice(0, 10);

const PAGE = `<!DOCTYPE html><html lang="en"><head><title>Offer</title></head><body><h1>Offer</h1><fieldset data-wd-question="budget"><legend>Which budget?</legend><label><input type="radio" name="budget" value="low"> 50k</label><label><input type="radio" name="budget" value="high"> 120k</label></fieldset></body></html>`;

export async function person(name: string, lang: Lang) {
  const email = `${name}@example.com`;
  const [user] = await db.insert(users).values({ email, name: NAME, lang, passwordHash: await hashUserPassword(PASSWORD) }).returning();
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: name, settings: { docDefaults: { ...DEFAULT_DOC_DEFAULTS, watermark: true } } }).returning();
  await db.insert(members).values({ orgId: org.id, userId: user.id, role: "admin" });
  return { user, org, email };
}

/** A person whose company has one of everything that shows a time. */
export async function seed(name: string, lang: Lang) {
  const { user, org, email } = await person(name, lang);
  await db.update(users).set({ pendingEmail: `new-${email}`, pendingEmailHash: name, pendingEmailExpires: new Date(Date.UTC(2030, 11, 22, 23, M.mailExpires)) }).where(eq(users.id, user.id));
  await db.insert(departments).values({ orgId: org.id, name: "Sales", cadence: "monthly" });
  await db.insert(invites).values({ orgId: org.id, email: "colleague@example.com", token: name, createdAt: at(M.invited) });
  await db.insert(apiTokens).values({ userId: user.id, orgId: org.id, name: "Laptop", hash: name, prefix: "wd_walk", createdAt: at(M.token), lastUsedAt: at(M.tokenUsed) });
  await db.insert(knowledgeFiles).values({ orgId: org.id, name: "catalogue.txt", kind: "text", status: "ready", uploadedBy: user.id, pages: [{ page: 1, text: "Cup" }], pageCount: 1, cardsExtracted: 1, createdAt: at(M.file) });

  const project = async (kind: "slides" | "page", title: string, updated: number, markdown: string, versions: number[], pub: [number, number]) => {
    const [deck] = await db.insert(decks).values({ orgId: org.id, ownerId: user.id, kind, title, lang: "en", markdown, status: "published", updatedAt: at(updated) }).returning();
    if (kind === "slides") await db.insert(deckValues).values({ deckId: deck.id, key: "price", data: { key: "price", label: "Unit price", value: 86, source: null, edited: { by: user.id, at: at(M.edited).toISOString(), original: 68 } } });
    const html = kind === "slides" ? await draftForReaders(deck, org) : PAGE;
    const rows = await db.insert(deckVersions).values(versions.map((minute, i) => ({ deckId: deck.id, version: i + 1, markdown, html, slides: 2, slideTitles: ["Cups", "Terms"], createdBy: user.id, createdAt: at(minute) }))).returning();
    const newest = rows[rows.length - 1];
    await db.update(decks).set({ currentVersionId: newest.id }).where(eq(decks.id, deck.id));
    const [publication] = await db.insert(publications).values({ orgId: org.id, deckId: deck.id, versionId: newest.id, version: newest.version, slug: `${name}-${kind}`, publishedAt: at(pub[0]), updatedAt: at(pub[1]) }).returning();
    return { id: deck.id, slug: publication.slug, publicationId: publication.id };
  };
  const visited = async (publicationId: string, lastSeen: number, ...started: number[]) => {
    const [visitor] = await db.insert(visitors).values({ publicationId, vid: "device-1", country: "DE", device: "电脑", visits: started.length, lastSeenAt: at(lastSeen) }).returning();
    await db.insert(visits).values(started.map((minute) => ({ id: `${publicationId}-${minute}`, visitorId: visitor.id, publicationId, country: "DE", device: "电脑", totalDwellMs: 42_000, startedAt: at(minute), lastSeenAt: at(minute) })));
  };
  const slides = await project("slides", "Cups for spring", M.slides, "# Cups\n\nUnit price {{v:price}}\n\n---\n\n## Terms\n\n- 45 days\n- FOB Ningbo", [M.version1, M.version2], [M.published, M.republished]);
  await visited(slides.publicationId, M.visitor, M.firstVisit, M.visit);
  await db.insert(notifications).values({ orgId: org.id, publicationId: slides.publicationId, kind: "first_open", channel: "email", status: "sent", createdAt: at(M.alert) });
  await db.insert(deckTranslations).values({ deckId: slides.id, lang: "de", markdown: "# Becher", provider: "deepseek", updatedAt: at(M.translated) });
  const page = await project("page", "Offer", M.page, "", [M.pageVersion], [M.pagePublished, M.pageRepublished]);
  await visited(page.publicationId, M.pageVisit, M.pageVisit);
  await db.insert(pageResponses).values({ deckId: page.id, version: 1, name: "Anna", answers: { budget: ["low"] }, ipHash: "walk", createdAt: at(M.answer) });
  return { user, org, email, slides, page };
}
export type Seeded = Awaited<ReturnType<typeof seed>>;

type Row = { what: string; path: string; minutes: number[]; day?: true; panel?: "tools"; slide?: string };
/** Each page of the report's table, and the minutes it has to show. `day`: it shows the day alone. */
export const pages = ({ slides, page }: Pick<Seeded, "slides" | "page">): Row[] => [
  { what: "home", path: "/home", minutes: [M.slides, M.page] },
  { what: "dashboard", path: "/dashboard", minutes: [M.visit, M.firstVisit] },
  { what: "knowledge", path: "/knowledge", minutes: [M.file] },
  { what: "settings", path: "/settings", minutes: [M.invited], day: true },
  { what: "account", path: "/settings/account", minutes: [M.mailExpires, M.token, M.tokenUsed] },
  { what: "slides readers", path: `/slides/${slides.id}?tab=analytics`, minutes: [M.visit, M.firstVisit, M.visitor, M.alert], panel: "tools" },
  { what: "slides link", path: `/slides/${slides.id}?tab=publish`, minutes: [M.published, M.republished] },
  { what: "slides languages", path: `/slides/${slides.id}?tab=languages`, minutes: [M.translated] },
  { what: "slides versions", path: `/slides/${slides.id}?tab=versions`, minutes: [M.version1, M.version2] },
  { what: "slides numbers", path: `/slides/${slides.id}?tab=data`, minutes: [M.edited], panel: "tools", slide: "Cups" },
  { what: "page readers", path: `/pages/${page.id}?tab=analytics`, minutes: [M.pageVisit], panel: "tools" },
  { what: "page answers", path: `/pages/${page.id}?tab=answers`, minutes: [M.answer], panel: "tools" },
  { what: "page link", path: `/pages/${page.id}?tab=publish`, minutes: [M.pagePublished, M.pageRepublished] },
  { what: "page versions", path: `/pages/${page.id}?tab=versions`, minutes: [M.pageVersion] },
];
/** What is wrong with a page's text, or nothing: a time it should have and lacks, or one in the server's zone. */
export function wrongIn(text: string, row: Pick<Row, "minutes" | "day">, zone: Zone, lang: Lang): string[] {
  const has = (s: string) => text.toLowerCase().includes(s.toLowerCase());
  const missing = row.minutes.map((m) => reads(zone, m, lang, !row.day)).filter((s) => !has(s)).map((s) => `lacks ${s}`);
  const servers = zone === "UTC" ? null : row.day ? (has(reads("UTC", row.minutes[0], lang, false)) ? "the server's day" : null) : text.match(SERVERS_TIME)?.[0];
  return servers ? [...missing, `shows ${servers}`] : missing;
}

/** A company with four links sent, a minute before and after the last 7 days begin in Shanghai and in Los Angeles; and how many count in each. */
export async function sevenDays(name: string, lang: Lang) {
  const who = await person(name, lang), now = Date.now();
  const start = (zone: Zone) => Date.parse(`${dayIn(zone, now)}T00:00:00Z`) - AHEAD[zone] * 3_600_000 - 7 * 86_400_000;
  const sent = (["Asia/Shanghai", "America/Los_Angeles"] as const).flatMap((zone) => [-1, 1].map((minute) => start(zone) + minute * 60_000));
  for (const [i, moment] of sent.entries()) {
    const [deck] = await db.insert(decks).values({ orgId: who.org.id, ownerId: who.user.id, kind: "slides", title: `Sent ${i}`, lang: "en", markdown: "# One", status: "published" }).returning();
    const [version] = await db.insert(deckVersions).values({ deckId: deck.id, version: 1, markdown: "# One", html: "", slides: 1, slideTitles: ["One"], createdBy: who.user.id }).returning();
    await db.insert(publications).values({ orgId: who.org.id, deckId: deck.id, versionId: version.id, version: 1, slug: `${name}-${i}`, publishedAt: new Date(moment) });
  }
  return { ...who, sent: sent.map((s) => new Date(s).toISOString()), count: (zone: Zone) => sent.filter((s) => s >= start(zone)).length };
}
/** The number the dashboard shows over "slides sent this week". */
export const sentIn = (text: string, lang: Lang) => Number(text.match(new RegExp(`(\\d+)\\s+${translate(lang, "本周发出的幻灯片")}`, "i"))?.[1] ?? NaN);
