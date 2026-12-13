// Report storage: loading a deck's values, charts and source files, and saving one chat turn.
import { eq } from "drizzle-orm";
import type { DeckChart, DeckData, DeckValue } from "@webdeck/deck";
import { db, withTransaction } from "@/lib/db";
import { deckCharts, deckMessages, deckSources, deckValues, decks, knowledgeFiles, type orgs } from "@/lib/db/schema";
import { findStyleProblems } from "@/lib/ai/style-rules";
import { createVersion, type DbExecutor } from "@/lib/publish";
import { mergeValues } from "./merge";
import { validateValues, type SourceFile } from "./sources";
import { assembleMarkdown, carryReferencedValues, dedupeByKey, otherSlideNotices, pickCharts, reportSlides, turnNotices } from "./turn";

type Deck = typeof decks.$inferSelect;
type Org = typeof orgs.$inferSelect;

export async function loadDeckData(deckId: string, exec: DbExecutor = db): Promise<DeckData> {
  const [values, charts] = await Promise.all([
    exec.select({ key: deckValues.key, data: deckValues.data }).from(deckValues).where(eq(deckValues.deckId, deckId)),
    exec.select({ key: deckCharts.key, data: deckCharts.data }).from(deckCharts).where(eq(deckCharts.deckId, deckId)),
  ]);
  return {
    values: Object.fromEntries(values.map((r) => [r.key, r.data])),
    charts: Object.fromEntries(charts.map((r) => [r.key, r.data])),
  };
}

/** The files attached to this report (deck_sources), in the shape validateValues and the prompt expect. */
export async function loadSources(deckId: string): Promise<SourceFile[]> {
  const rows = await db
    .select({ id: knowledgeFiles.id, name: knowledgeFiles.name, kind: knowledgeFiles.kind, pages: knowledgeFiles.pages, sheets: knowledgeFiles.sheets })
    .from(deckSources)
    .innerJoin(knowledgeFiles, eq(knowledgeFiles.id, deckSources.fileId))
    .where(eq(deckSources.deckId, deckId))
    .orderBy(deckSources.addedAt);
  return rows.map((r) => ({ id: r.id, name: r.name, kind: r.kind, pages: r.pages.map((p) => ({ page: p.page, text: p.text })), sheets: r.sheets ?? null }));
}

/**
 * Verifies and saves one finished AI turn in a single transaction: values are checked against the source
 * files, merged into the deck_values read inside the transaction (so a manual edit made during generation
 * wins), values/charts are rewritten, the Markdown is assembled (slide scope replaces only that slide), a
 * version with the data snapshot is created and the assistant reply is stored.
 */
export async function saveTurn(opts: {
  deck: Deck; org: Org; userId: string; instruction: string; slideIndex: number | null;
  slides: string[]; values: DeckValue[]; charts: DeckChart[]; reply: string;
  /** <data> entries the stream parser rejected as malformed; reported as notices. */
  rejected: { key: string; reason: string }[];
  /** Everything the employee wrote in this conversation; a value without a source must appear in it. */
  userText: string;
}): Promise<{ versionId: string; markdown: string; data: DeckData; notices: string[] }> {
  const { deck, org, userId, slideIndex } = opts;
  const scope = slideIndex === null ? "deck" : "slide";
  const incomingValues = dedupeByKey(opts.values);
  const incomingCharts = dedupeByKey(opts.charts);
  const validation = validateValues(incomingValues, await loadSources(deck.id), opts.userText);

  return withTransaction(async (tx) => {
    // Lock and re-read the deck so a Markdown edit saved during generation is the base for a slide replacement.
    const [fresh] = await tx.select().from(decks).where(eq(decks.id, deck.id)).for("update");
    if (!fresh) throw new Error("幻灯片不存在");
    const markdown = assembleMarkdown(fresh.markdown, opts.slides, slideIndex);
    const [valueRows, chartRows] = await Promise.all([
      tx.select({ key: deckValues.key, data: deckValues.data }).from(deckValues).where(eq(deckValues.deckId, deck.id)).for("update"),
      tx.select({ key: deckCharts.key, data: deckCharts.data }).from(deckCharts).where(eq(deckCharts.deckId, deck.id)).for("update"),
    ]);
    const current = Object.fromEntries(valueRows.map((r) => [r.key, r.data]));
    const currentCharts = Object.fromEntries(chartRows.map((r) => [r.key, r.data]));
    const charts = pickCharts(currentCharts, incomingCharts, markdown, scope);
    const carried = scope === "deck" ? carryReferencedValues(current, validation.values, markdown, Object.values(charts)) : [];
    const merged = mergeValues(current, [...carried, ...validation.values], { scope });
    const data: DeckData = { values: merged.values, charts };

    await tx.delete(deckValues).where(eq(deckValues.deckId, deck.id));
    await tx.delete(deckCharts).where(eq(deckCharts.deckId, deck.id));
    const valueInserts = Object.values(data.values).map((v) => ({ deckId: deck.id, key: v.key, data: v }));
    const chartInserts = Object.values(data.charts).map((c) => ({ deckId: deck.id, key: c.key, data: c }));
    if (valueInserts.length) await tx.insert(deckValues).values(valueInserts);
    if (chartInserts.length) await tx.insert(deckCharts).values(chartInserts);

    const version = await createVersion(fresh, org, markdown, userId, opts.instruction.slice(0, 200), data, tx);

    const labels = Object.fromEntries([...Object.values(current), ...incomingValues].map((v) => [v.key, v.label]));
    const written = opts.slides.filter((x) => x.trim()).length;
    const shared = slideIndex === null ? [] : otherSlideNotices({
      slides: reportSlides(markdown), written: [slideIndex, slideIndex + written], before: { values: current, charts: currentCharts }, after: data,
    });
    const notices = [...turnNotices({
      labels,
      dropped: [...opts.rejected, ...validation.dropped],
      // A correction to a manually edited value was not applied; sourceChanged reports it instead.
      corrected: validation.corrected.filter((c) => !current[c.key]?.edited),
      sourceChanged: merged.sourceChanged,
      styleProblems: findStyleProblems(slideIndex === null ? markdown : opts.slides.join("\n\n")),
    }), ...shared];
    await tx.insert(deckMessages).values({ deckId: deck.id, userId: null, role: "assistant", content: opts.reply, slideIndex, notices: notices.length ? notices : null });
    return { versionId: version.id, markdown, data, notices };
  });
}
