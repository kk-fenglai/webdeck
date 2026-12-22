import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { decks, deckVersions } from "@/lib/db/schema";
import { requireMembership } from "@/lib/tenant";
import { renderDeckHtml, sourceFileNames } from "@/lib/publish";
import { accessFor } from "@/lib/slides/permissions";
import { can } from "@/lib/slides/permissions-core";
import { protectHtml } from "@/lib/slides/sharing";
import { loadDeckData } from "@/lib/slides/store";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

/** Serverless Chromium (@sparticuz) on Vercel, or wherever no browser is installed. */
const serverless = Boolean(process.env.VERCEL || !process.env.CHROMIUM_PATH);
// Serverless Chromium ships no CJK fonts, so the families the themes name are fetched for the render; Google serves them
// split by unicode-range, so only the characters on the slides are downloaded.
const CJK_FONTS = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@100..900&family=Noto+Serif+SC:wght@200..900&display=block">';

async function launch() {
  const { chromium } = await import("playwright-core");
  if (serverless) {
    const sparticuz = (await import("@sparticuz/chromium")).default;
    return chromium.launch({ executablePath: await sparticuz.executablePath(), args: sparticuz.args, headless: true });
  }
  return chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"], headless: true });
}

/**
 * PDF export of slides: one 16:9 page per slide, selectable text, clickable links (PRD 5.8). A PDF is a download, so it
 * needs download level, and carries the watermark when the space or company turns it on.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const m = await requireMembership();
  const { id } = await ctx.params;
  const [deck] = await db.select().from(decks).where(and(eq(decks.id, id), eq(decks.orgId, m.org.id))).limit(1);
  if (!deck || deck.kind === "page") return NextResponse.json({ error: "not found" }, { status: 404 });
  const access = await accessFor(m.user.id, m.org.id, deck);
  if (!access.level) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (!can(access.level, "download", access)) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const versionId = req.nextUrl.searchParams.get("version");
  let html: string;
  if (versionId) {
    const [v] = await db.select({ html: deckVersions.html }).from(deckVersions).where(and(eq(deckVersions.id, versionId), eq(deckVersions.deckId, deck.id))).limit(1);
    if (!v) return NextResponse.json({ error: "version not found" }, { status: 404 });
    html = v.html;
  } else {
    const [data, names] = await Promise.all([loadDeckData(deck.id), sourceFileNames(deck.id)]);
    html = renderDeckHtml(deck, m.org, deck.markdown, undefined, data, undefined, names).html;
  }
  const watermark = access.space?.watermark || access.docDefaults.watermark ? { name: m.user.name || m.user.email, date: new Date().toLocaleDateString("en-CA") } : null;
  html = protectHtml(html, { viewOnly: false, watermark });

  const started = Date.now();
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const doc = html.replace("<body>", '<body class="wd-print">');
    await page.setContent(serverless ? doc.replace("</head>", CJK_FONTS + "</head>") : doc, { waitUntil: "networkidle", timeout: 20_000 }).catch(() => {});
    await page.evaluate(() => (window as unknown as { webdeck?: { setMode: (m: string) => void } }).webdeck?.setMode("read"));
    await page.emulateMedia({ media: "print" });
    await page.evaluate(() => (document as Document & { fonts: FontFaceSet }).fonts?.ready);
    const pdf = await page.pdf({ width: "1280px", height: "720px", printBackground: true, preferCSSPageSize: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
    const name = encodeURIComponent(deck.title.replace(/[\\/:*?"<>|]+/g, "-")) + ".pdf";
    return new NextResponse(new Uint8Array(pdf), {
      headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename*=UTF-8''${name}`, "x-render-ms": String(Date.now() - started), "cache-control": "private, no-store" },
    });
  } finally {
    await browser.close();
  }
}
