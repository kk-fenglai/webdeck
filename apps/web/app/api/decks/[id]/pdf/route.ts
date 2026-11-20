import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { decks, deckVersions } from "@/lib/db/schema";
import { requireMembership } from "@/lib/tenant";
import { renderDeckHtml } from "@/lib/publish";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

async function launch() {
  const { chromium } = await import("playwright-core");
  if (process.env.VERCEL || !process.env.CHROMIUM_PATH) {
    const sparticuz = (await import("@sparticuz/chromium")).default;
    return chromium.launch({ executablePath: await sparticuz.executablePath(), args: sparticuz.args, headless: true });
  }
  return chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"], headless: true });
}

/** PDF export: one 16:9 page per slide, selectable text, clickable links (PRD 5.8). */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const m = await requireMembership();
  const { id } = await ctx.params;
  const [deck] = await db.select().from(decks).where(and(eq(decks.id, id), eq(decks.orgId, m.org.id))).limit(1);
  if (!deck || deck.kind === "report") return NextResponse.json({ error: "not found" }, { status: 404 });

  const versionId = req.nextUrl.searchParams.get("version");
  let html: string;
  if (versionId) {
    const [v] = await db.select({ html: deckVersions.html }).from(deckVersions).where(and(eq(deckVersions.id, versionId), eq(deckVersions.deckId, deck.id))).limit(1);
    if (!v) return NextResponse.json({ error: "version not found" }, { status: 404 });
    html = v.html;
  } else {
    html = renderDeckHtml(deck, m.org, deck.markdown).html;
  }

  const started = Date.now();
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.setContent(html.replace("<body>", '<body class="wd-print">'), { waitUntil: "networkidle", timeout: 20_000 }).catch(() => {});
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
