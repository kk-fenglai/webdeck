import { NextRequest, NextResponse } from "next/server";
import { requireProject } from "@/lib/tenant";
import { draftForReaders } from "@/lib/publish";
import { accessFor } from "@/lib/slides/permissions";
import { can } from "@/lib/slides/permissions-core";
import { protectHtml } from "@/lib/slides/sharing";
import { newNonce, sealSlides } from "@/lib/slides/seal";
import { renderPdf } from "@/lib/slides/pdf";
import { pictureLoader } from "@/lib/slides/pictures";
import { logFailure } from "@/lib/errors";
import { msg, type Refused } from "@/lib/i18n/errors";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

/**
 * PDF export of slides: one 16:9 page per slide, selectable text, clickable links (PRD 5.8). A PDF is a download, so it
 * needs download level, and carries the watermark when the space or company turns it on. `?sources=1` adds the source
 * names under the charts.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const m = await requireProject(id);
  if (!m || m.deck.kind === "page") return NextResponse.json({ error: msg("slides.missing") } satisfies Refused, { status: 404 });
  const { deck } = m;
  const access = await accessFor(m.user.id, m.org.id, deck);
  if (!access.level) return NextResponse.json({ error: msg("slides.missing") } satisfies Refused, { status: 404 });
  if (!can(access.level, "download", access)) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const watermark = access.space?.watermark || access.docDefaults.watermark ? { name: m.user.name || m.user.email, date: new Date().toLocaleDateString("en-CA") } : null;
  const html = protectHtml(await draftForReaders(deck, m.org, { sources: req.nextUrl.searchParams.get("sources") === "1" }), { viewOnly: false, watermark });

  const started = Date.now();
  let pdf: Uint8Array;
  try {
    pdf = await renderPdf(sealSlides(html, newNonce()), pictureLoader());
  } catch (e) {
    logFailure("pdf export", e, { deck: deck.id, ms: Date.now() - started });
    return NextResponse.json({ error: msg("pdf.failed") } satisfies Refused, { status: 500 });
  }
  const name = encodeURIComponent(deck.title.replace(/[\\/:*?"<>|]+/g, "-")) + ".pdf";
  return new NextResponse(new Uint8Array(pdf), {
    headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename*=UTF-8''${name}`, "x-render-ms": String(Date.now() - started), "cache-control": "private, no-store" },
  });
}
