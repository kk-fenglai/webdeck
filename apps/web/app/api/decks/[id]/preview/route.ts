import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { decks, deckTranslations } from "@/lib/db/schema";
import { requireMembership } from "@/lib/tenant";
import { renderDeckHtml, sourceFileNames } from "@/lib/publish";
import { requireLevel } from "@/lib/reports/permissions";
import { loadDeckData } from "@/lib/reports/store";

export const dynamic = "force-dynamic";

/** Preview of the current draft (or one of its translations) as the reader would see it, without tracking. Reports need view level and render with their numbers. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const m = await requireMembership();
  const { id } = await ctx.params;
  const [deck] = await db.select().from(decks).where(and(eq(decks.id, id), eq(decks.orgId, m.org.id))).limit(1);
  if (!deck) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (deck.kind === "report") {
    try { await requireLevel(m.user.id, m.org.id, deck, "view"); } catch { return NextResponse.json({ error: "not found" }, { status: 404 }); }
    const [data, names] = await Promise.all([loadDeckData(deck.id), sourceFileNames(deck.id)]);
    const { html } = renderDeckHtml(deck, m.org, deck.markdown, undefined, data, undefined, names);
    return new NextResponse(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store" } });
  }
  const lang = req.nextUrl.searchParams.get("lang");
  let markdown = deck.markdown, l = deck.lang;
  if (lang && lang !== deck.lang) {
    const [t] = await db.select().from(deckTranslations).where(and(eq(deckTranslations.deckId, id), eq(deckTranslations.lang, lang))).limit(1);
    if (!t) return NextResponse.json({ error: "no translation" }, { status: 404 });
    markdown = t.markdown; l = lang;
  }
  const { html } = renderDeckHtml({ ...deck, lang: l }, m.org, markdown);
  return new NextResponse(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store" } });
}
