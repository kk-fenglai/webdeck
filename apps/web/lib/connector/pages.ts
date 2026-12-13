// What the Claude connector does to a member's pages. Every function acts as the member the access token belongs to,
// and only ever sees the pages that member created.
import { and, desc, eq, gte, inArray, isNull } from "drizzle-orm";
import { isThemeSlug, parseTheme, type DeckData } from "@webdeck/deck";
import { db, withTransaction } from "@/lib/db";
import { deckCharts, deckMessages, deckSources, deckValues, decks, generations, knowledgeFiles, publications } from "@/lib/db/schema";
import type { Membership } from "@/lib/tenant";
import { createVersion } from "@/lib/publish";
import { isRunning } from "@/lib/slides/running";
import { loadDeckData } from "@/lib/slides/store";
import { assembleMarkdown, reportSlides } from "@/lib/slides/turn";
import { publishReportAs, PublishRefused } from "@/lib/slides/publishing";
import { pageLang } from "@/lib/first-turn";
import { appUrl, shareUrl } from "@/lib/urls";
import { ConnectorError, contentProblem, mergeData, type ChartInput, type ValueInput } from "./content";
import { turnState, type TurnState } from "./limits";
import { SLIDES_KINDS } from "@/lib/kinds";

const VERSION_NOTE = "来自 Claude";
export const studioUrl = (id: string) => appUrl(`/slides/${id}`);
const revisionOf = (deck: { updatedAt: Date }) => deck.updatedAt.toISOString();
const mine = (m: Membership) => and(eq(decks.orgId, m.org.id), eq(decks.ownerId, m.user.id), inArray(decks.kind, SLIDES_KINDS));

async function own(m: Membership, id: string) {
  const [deck] = await db.select().from(decks).where(and(eq(decks.id, String(id)), mine(m))).limit(1);
  if (!deck) throw new ConnectorError("No page with this id among the pages you created. Call list_pages to see them.");
  return deck;
}

const liveLink = async (deckId: string) => {
  const [pub] = await db.select().from(publications).where(and(eq(publications.deckId, deckId), isNull(publications.revokedAt))).limit(1);
  return pub ?? null;
};

export async function listPages(m: Membership) {
  const rows = await db.select({ id: decks.id, title: decks.title, updatedAt: decks.updatedAt, slug: publications.slug, revokedAt: publications.revokedAt })
    .from(decks).leftJoin(publications, eq(publications.deckId, decks.id)).where(mine(m)).orderBy(desc(decks.updatedAt)).limit(100);
  return rows.map((r) => ({ id: r.id, title: r.title, updated_at: r.updatedAt.toISOString(), public_url: r.slug && !r.revokedAt ? shareUrl(r.slug) : null }));
}

/** Whether the page's last AI turn is being written, was saved, or failed and why. */
async function lastTurn(deckId: string): Promise<TurnState> {
  const [last] = await db.select({ role: deckMessages.role, createdAt: deckMessages.createdAt }).from(deckMessages)
    .where(eq(deckMessages.deckId, deckId)).orderBy(desc(deckMessages.createdAt)).limit(1);
  const running = isRunning(deckId);
  if (last?.role !== "user" || running) return turnState({ lastRole: last?.role ?? null, running, failure: null });
  const [run] = await db.select({ error: generations.error }).from(generations)
    .where(and(eq(generations.deckId, deckId), eq(generations.kind, "report"), eq(generations.status, "failed"), gte(generations.createdAt, last.createdAt))) // kind-audit:ok
    .orderBy(desc(generations.createdAt)).limit(1);
  return turnState({ lastRole: "user", running: false, failure: run?.error ?? null });
}

const sourcesOf = async (deckId: string) => {
  const rows = await db.select({ id: knowledgeFiles.id, name: knowledgeFiles.name, status: knowledgeFiles.status, error: knowledgeFiles.error, url: knowledgeFiles.sourceUrl })
    .from(deckSources).innerJoin(knowledgeFiles, eq(knowledgeFiles.id, deckSources.fileId)).where(eq(deckSources.deckId, deckId)).orderBy(deckSources.addedAt);
  return rows.map((f) => ({ id: f.id, name: f.name, ...(f.url ? { url: f.url } : {}), ...(f.status === "failed" ? { read: false, error: f.error } : { read: true }) }));
};

export async function readPage(m: Membership, id: string) {
  const deck = await own(m, id);
  const [data, pub, turn, sources] = await Promise.all([loadDeckData(deck.id), liveLink(deck.id), lastTurn(deck.id), sourcesOf(deck.id)]);
  return {
    id: deck.id, title: deck.title, ...turn, theme: deck.theme, revision: revisionOf(deck), studio_url: studioUrl(deck.id),
    public_url: pub ? shareUrl(pub.slug) : null,
    slides: reportSlides(deck.markdown),
    values: Object.values(data.values).map((v) => ({ key: v.key, label: v.label, value: v.value, unit: v.unit, derived: v.source?.kind === "derived" ? { op: v.source.op, of: v.source.of } : undefined })),
    charts: Object.values(data.charts),
    sources,
  };
}

type Content = { slides?: string[]; values?: ValueInput[]; charts?: ChartInput[] };

/** Saves checked content as a new version of the deck, inside `tx`. Nothing is written when the content has a problem. */
async function save(tx: Parameters<Parameters<typeof withTransaction>[0]>[0], m: Membership, deck: typeof decks.$inferSelect, markdown: string, data: DeckData) {
  const problem = contentProblem(reportSlides(markdown), data);
  if (problem) throw new ConnectorError(problem);
  await tx.delete(deckValues).where(eq(deckValues.deckId, deck.id));
  await tx.delete(deckCharts).where(eq(deckCharts.deckId, deck.id));
  const values = Object.values(data.values).map((v) => ({ deckId: deck.id, key: v.key, data: v }));
  const charts = Object.values(data.charts).map((c) => ({ deckId: deck.id, key: c.key, data: c }));
  if (values.length) await tx.insert(deckValues).values(values);
  if (charts.length) await tx.insert(deckCharts).values(charts);
  await createVersion(deck, m.org, markdown, m.user.id, VERSION_NOTE, data, tx);
  const [saved] = await tx.select({ updatedAt: decks.updatedAt }).from(decks).where(eq(decks.id, deck.id)).limit(1);
  return revisionOf(saved);
}

const theme = (slug: string | undefined, fallback: string) => {
  if (slug === undefined) return parseTheme(fallback);
  if (!isThemeSlug(slug)) throw new ConnectorError(`Unknown theme "${slug}". The themes are listed in this server's instructions.`);
  return slug;
};

export async function createPage(m: Membership, input: { title: string; theme?: string } & Required<Pick<Content, "slides">> & Content) {
  const title = String(input.title ?? "").trim().slice(0, 120);
  if (!title) throw new ConnectorError("A page needs a title.");
  const slides = input.slides.map((s) => s.trim()).filter(Boolean);
  if (!slides.length) throw new ConnectorError("A page needs at least one slide.");
  const data = mergeData({ values: {}, charts: {} }, input.values, input.charts);
  const markdown = assembleMarkdown("", slides, null);
  return withTransaction(async (tx) => {
    const [deck] = await tx.insert(decks).values({
      orgId: m.org.id, ownerId: m.user.id, kind: "slides", departmentId: null, period: null, title,
      lang: pageLang(title + slides.join("\n").slice(0, 400)), theme: theme(input.theme, m.org.settings.defaultTheme ?? ""), markdown: "",
    }).returning();
    const revision = await save(tx, m, deck, markdown, data);
    return { id: deck.id, revision, studio_url: studioUrl(deck.id) };
  });
}

export async function updatePage(m: Membership, input: { id: string; revision: string; title?: string; theme?: string; slide?: { number: number; markdown: string } } & Content) {
  const deck = await own(m, input.id);
  if (isRunning(deck.id)) throw new ConnectorError("WebDeck is still writing this page. Wait until read_page reports the status \"ready\", then read it and make your change.");
  if (input.slides && !input.slides.some((s) => s.trim())) throw new ConnectorError("A page needs at least one slide.");
  if (input.slides && input.slide) throw new ConnectorError('Give either "slides" (the whole page) or "slide" (one slide), not both.');
  const revision = await withTransaction(async (tx) => {
    const [fresh] = await tx.select().from(decks).where(eq(decks.id, deck.id)).for("update");
    if (!fresh || revisionOf(fresh) !== input.revision) throw new ConnectorError("The page changed after you read it. Call read_page again and redo your change on what it returns.");
    const count = reportSlides(fresh.markdown).length;
    if (input.slide && !(Number.isInteger(input.slide.number) && input.slide.number >= 1 && input.slide.number <= count)) throw new ConnectorError(`The page has ${count} slides; there is no slide ${input.slide.number}.`);
    const markdown = input.slides ? assembleMarkdown(fresh.markdown, input.slides.map((s) => s.trim()), null)
      : input.slide ? assembleMarkdown(fresh.markdown, [input.slide.markdown.trim()], input.slide.number - 1)
      : fresh.markdown;
    const data = mergeData(await loadDeckData(deck.id, tx), input.values, input.charts);
    const title = input.title === undefined ? fresh.title : String(input.title).trim().slice(0, 120);
    if (!title) throw new ConnectorError("A page needs a title.");
    const next = { ...fresh, title, theme: theme(input.theme, fresh.theme) };
    await tx.update(decks).set({ title: next.title, theme: next.theme }).where(eq(decks.id, deck.id));
    return save(tx, m, next, markdown, data);
  });
  const pub = await liveLink(deck.id);
  return {
    id: deck.id, revision, studio_url: studioUrl(deck.id),
    ...(pub ? { note: `The public link ${shareUrl(pub.slug)} still shows the version published earlier. Tell the user; it updates only when they ask you to publish again.` } : {}),
  };
}

export async function publishPage(m: Membership, id: string) {
  const deck = await own(m, id);
  const pub = await publishReportAs(m.user.id, m.org, deck).catch((e) => { throw e instanceof PublishRefused ? new ConnectorError(e.message) : e; });
  const [now] = await db.select({ updatedAt: decks.updatedAt }).from(decks).where(eq(decks.id, deck.id)).limit(1);
  // publishing touches the page, so the revision Claude holds is renewed here rather than by another read
  return { id: deck.id, public_url: shareUrl(pub.slug), version: pub.version, revision: revisionOf(now) };
}
