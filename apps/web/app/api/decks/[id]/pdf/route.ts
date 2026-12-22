import { NextRequest, NextResponse } from "next/server";
import { requireProject } from "@/lib/tenant";
import { draftForReaders } from "@/lib/publish";
import { accessFor } from "@/lib/slides/permissions";
import { can } from "@/lib/slides/permissions-core";
import { protectHtml } from "@/lib/slides/sharing";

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
 * needs download level, and carries the watermark when the space or company turns it on. `?sources=1` adds the source
 * names under the charts.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const m = await requireProject(id);
  if (!m || m.deck.kind === "page") return NextResponse.json({ error: "not found" }, { status: 404 });
  const { deck } = m;
  const access = await accessFor(m.user.id, m.org.id, deck);
  if (!access.level) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (!can(access.level, "download", access)) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const watermark = access.space?.watermark || access.docDefaults.watermark ? { name: m.user.name || m.user.email, date: new Date().toLocaleDateString("en-CA") } : null;
  const html = protectHtml(await draftForReaders(deck, m.org, { sources: req.nextUrl.searchParams.get("sources") === "1" }), { viewOnly: false, watermark });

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
