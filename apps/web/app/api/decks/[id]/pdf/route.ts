import { NextRequest, NextResponse } from "next/server";
import { requireProject } from "@/lib/tenant";
import { draftForReaders } from "@/lib/publish";
import { accessFor } from "@/lib/slides/permissions";
import { can } from "@/lib/slides/permissions-core";
import { protectHtml } from "@/lib/slides/sharing";
import { watermarkFor } from "@/lib/slides/watermark";
import { newNonce, sealSlides } from "@/lib/slides/seal";
import { renderPdf } from "@/lib/slides/pdf";
import { CONTINUED } from "@/lib/slides/pdf-client";
import { pdfDeckImages } from "@/lib/slides/images";
import { pictureLoader } from "@/lib/slides/pictures";
import { logFailure } from "@/lib/errors";
import { msg, type Refused } from "@/lib/i18n/errors";
import { deadline, PDF_BUDGET_MS } from "@/lib/time-budget";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * PDF export of slides: 16:9 pages, one per slide and more where a slide does not fit, selectable text, clickable links (PRD 5.8). A PDF is a download, so it
 * needs download level, and carries the watermark when the space or company turns it on. `?sources=1` adds the source
 * names under the charts. A header names the slides that took more than one page.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const signal = deadline(PDF_BUDGET_MS, Date.now());
  const { id } = await ctx.params;
  const m = await requireProject(id);
  if (!m || m.deck.kind === "page") return NextResponse.json({ error: msg("slides.missing") } satisfies Refused, { status: 404 });
  const { deck } = m;
  const access = await accessFor(m.user.id, m.org.id, deck);
  if (!access.level) return NextResponse.json({ error: msg("slides.missing") } satisfies Refused, { status: 404 });
  if (!can(access.level, "download", access)) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const watermark = await watermarkFor(m.user, access);
  const html = protectHtml(await draftForReaders(deck, m.org, { sources: req.nextUrl.searchParams.get("sources") === "1" }), { viewOnly: false, watermark });

  const started = Date.now();
  let made: Awaited<ReturnType<typeof renderPdf>>;
  try {
    const { html: pdfHtml, loadPicture } = await pdfDeckImages(html, deck.id, pictureLoader(), { signal });
    made = await renderPdf(sealSlides(pdfHtml, newNonce()), loadPicture, signal);
  } catch (e) {
    logFailure("pdf export", e, { deck: deck.id, ms: Date.now() - started });
    // the error itself, not signal.aborted: the time can run out while the browser of a failed export closes
    const slow = e === signal.reason;
    return NextResponse.json({ error: msg(slow ? "pdf.slow" : "pdf.failed") } satisfies Refused, { status: slow ? 504 : 500 });
  }
  const name = encodeURIComponent(deck.title.replace(/[\\/:*?"<>|]+/g, "-")) + ".pdf";
  return new NextResponse(new Uint8Array(made.pdf), {
    headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename*=UTF-8''${name}`, [CONTINUED]: made.continued.join(), "x-render-ms": String(Date.now() - started), "cache-control": "private, no-store" },
  });
}
