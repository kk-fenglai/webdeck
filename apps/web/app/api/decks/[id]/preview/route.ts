import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { decks, deckTranslations } from "@/lib/db/schema";
import { requireMembership } from "@/lib/tenant";
import { renderDeckHtml, sourceFileNames } from "@/lib/publish";
import { pageDocUrl } from "@/lib/pages/doc";
import { frameWrapper, wrapperCsp } from "@/lib/pages/frame";
import { accessFor, requireLevel } from "@/lib/reports/permissions";
import { can } from "@/lib/reports/permissions-core";
import { protectHtml } from "@/lib/reports/sharing";
import { loadDeckData } from "@/lib/reports/store";
import { appUrl } from "@/lib/urls";
import { getLang } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

/**
 * Preview of the current draft (or one of its translations) as the reader would see it, without tracking.
 * Reports need view level and render with their numbers. Free pages need view level and frame their current version. `?download=1` returns the file (download level);
 * people who may not download get the view-only guard, and the watermark when the space or company turns it on.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const m = await requireMembership();
  const { id } = await ctx.params;
  const [deck] = await db.select().from(decks).where(and(eq(decks.id, id), eq(decks.orgId, m.org.id))).limit(1);
  if (!deck) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (deck.kind === "report") {
    const access = await accessFor(m.user.id, m.org.id, deck);
    if (!access.level) return NextResponse.json({ error: "not found" }, { status: 404 });
    const canDownload = can(access.level, "download", access);
    const download = req.nextUrl.searchParams.get("download") === "1";
    if (download && !canDownload) return NextResponse.json({ error: "forbidden" }, { status: 403 });
    const [data, names] = await Promise.all([loadDeckData(deck.id), sourceFileNames(deck.id)]);
    const { html } = renderDeckHtml(deck, m.org, deck.markdown, undefined, data, undefined, names);
    if (download) {
      const file = encodeURIComponent(`${deck.title || "report"}.html`);
      return new NextResponse(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", "content-disposition": `attachment; filename="report.html"; filename*=UTF-8''${file}` } });
    }
    const watermark = access.space?.watermark || access.docDefaults.watermark ? { name: m.user.name || m.user.email, date: new Date().toLocaleDateString("en-CA") } : null;
    return new NextResponse(protectHtml(html, { viewOnly: !canDownload, watermark }), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store" } });
  }
  if (deck.kind === "page") {
    try { await requireLevel(m.user.id, m.org.id, deck, "view"); } catch { return NextResponse.json({ error: "not found" }, { status: 404 }); }
    if (!deck.currentVersionId) return NextResponse.json({ error: "no content" }, { status: 404 });
    const src = await pageDocUrl(deck.currentVersionId, true, 60 * 60_000, undefined, await getLang());
    return new NextResponse(frameWrapper({ title: deck.title, lang: deck.lang, src }), {
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", "content-security-policy": wrapperCsp(new URL(appUrl("")).origin) },
    });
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
