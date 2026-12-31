import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { deckTranslations } from "@/lib/db/schema";
import { requireProject } from "@/lib/tenant";
import { currentPageVersion, draftForReaders } from "@/lib/publish";
import { framingPage, htmlDownload, slidesResponse } from "@/lib/html-response";
import { editDocUrl, pageDocUrl } from "@/lib/pages/doc";
import { BY_HAND } from "@/lib/pages/finished";
import { frameWrapper, wrapperCsp } from "@/lib/pages/frame";
import { htmlMark, markRuns, pageProof } from "@/lib/pages/text-runs";
import { TEXTS_ID } from "@/lib/pages/text-messages";
import { accessFor } from "@/lib/slides/permissions";
import { can } from "@/lib/slides/permissions-core";
import { protectHtml } from "@/lib/slides/sharing";
import { watermarkFor } from "@/lib/slides/watermark";
import { appUrl } from "@/lib/urls";
import { getLang } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

/**
 * Preview of the current draft (or one of its translations, `?lang=`) as the reader would see it, without tracking.
 * Slides need view level and render with their numbers; `?download=1` returns the file (download level), with the source
 * names under its charts only for `&sources=1`, and people who may not download get the view-only guard, and the watermark when the space or company turns it on.
 * Free pages need view level and frame their current version. For somebody who may edit, the words that can be changed by hand come with it.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const m = await requireProject(id);
  if (!m) return NextResponse.json({ error: "not found" }, { status: 404 });
  const { deck } = m;
  if (deck.kind === "page") {
    const access = await accessFor(m.user.id, m.org.id, deck);
    if (!can(access.level, "view", access)) return NextResponse.json({ error: "not found" }, { status: 404 });
    const current = await currentPageVersion(id);
    if (!current) return NextResponse.json({ error: "no content" }, { status: 404 });
    const lang = await getLang();
    if (!can(access.level, "edit", access)) {
      const src = await pageDocUrl(current.versionId, true, 60 * 60_000, undefined, lang);
      return framingPage(frameWrapper({ title: deck.title, lang: deck.lang, src }), wrapperCsp(new URL(appUrl("")).origin), { headers: { "cache-control": "private, no-store" } });
    }
    const src = await editDocUrl(current.versionId, 60 * 60_000, lang);
    const words = JSON.stringify({ version: current.versionId, texts: markRuns(current.html).texts, mark: htmlMark(current.html), byHand: current.note === BY_HAND, ...pageProof(current.html) }).replace(/</g, "\\u003c");
    const head = `<script type="application/json" id="${TEXTS_ID}">${words}</script>`;
    return framingPage(frameWrapper({ title: deck.title, lang: deck.lang, src, head }), wrapperCsp(new URL(appUrl("")).origin), { headers: { "cache-control": "private, no-store" } });
  }

  const access = await accessFor(m.user.id, m.org.id, deck);
  if (!access.level) return NextResponse.json({ error: "not found" }, { status: 404 });
  const canDownload = can(access.level, "download", access);
  const download = req.nextUrl.searchParams.get("download") === "1";
  if (download && !canDownload) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const lang = req.nextUrl.searchParams.get("lang");
  let markdown = deck.markdown, l = deck.lang;
  if (lang && lang !== deck.lang) {
    const [t] = await db.select().from(deckTranslations).where(and(eq(deckTranslations.deckId, id), eq(deckTranslations.lang, lang))).limit(1);
    if (!t) return NextResponse.json({ error: "no translation" }, { status: 404 });
    markdown = t.markdown; l = lang;
  }
  const html = await draftForReaders({ ...deck, lang: l, markdown }, m.org, { sources: download && req.nextUrl.searchParams.get("sources") === "1" });
  if (download) return htmlDownload(html, `${deck.title || "slides"}.html`);
  const watermark = await watermarkFor(m.user, access);
  return slidesResponse(protectHtml(html, { viewOnly: !canDownload, watermark }), { headers: { "cache-control": "private, no-store" } });
}
