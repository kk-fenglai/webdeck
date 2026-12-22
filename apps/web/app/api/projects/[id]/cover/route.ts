import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { buildDeck, splitSlides } from "@webdeck/deck";
import { themeCss } from "@webdeck/deck/theme-css";
import { db } from "@/lib/db";
import { decks } from "@/lib/db/schema";
import { requireMembership } from "@/lib/tenant";
import { levelFor } from "@/lib/slides/permissions";
import { loadDeckData } from "@/lib/slides/store";
import { pageDocUrl } from "@/lib/pages/doc";
import { frameWrapper, wrapperCsp } from "@/lib/pages/frame";
import { appUrl } from "@/lib/urls";
import { getLang } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

const THUMB_HEAD = '<meta name="webdeck:mode" content="present"><style>.wd-counter,.wd-progress{display:none!important}body.wd-present .slide{box-shadow:none}</style>\n';

function firstSlide(markdown: string): string {
  const fm = markdown.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n/);
  const head = fm ? fm[0] : "";
  return head + (splitSlides(markdown.slice(head.length))[0] ?? "");
}

const CACHE = "private, max-age=300";

// theme-lint:off — standalone thumbnail document, not app chrome
const emptyPage = (lang: string) =>
  `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"></head><body style="margin:0;height:100vh;display:grid;place-items:center;background:#f4f3ef;color:#a09d95;font:600 64px/1.2 system-ui,sans-serif">${lang === "en" ? "Empty page" : "空白页面"}</body></html>`;
// theme-lint:on

/** The first slide of a project (a free page's current version, framed) as a standalone page, for the /home card thumbnails. Same access as opening the project. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const m = await requireMembership();
  const { id } = await ctx.params;
  const [deck] = await db.select().from(decks).where(and(eq(decks.id, id), eq(decks.orgId, m.org.id))).limit(1);
  if (!deck) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (!(await levelFor(m.user.id, m.org.id, deck))) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (deck.kind === "page") {
    const lang = await getLang();
    if (!deck.currentVersionId) return new NextResponse(emptyPage(lang), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": CACHE } });
    // The signed document URL outlives the cached wrapper (1 h against 5 min).
    const src = await pageDocUrl(deck.currentVersionId, true, 60 * 60_000, undefined, lang);
    return new NextResponse(frameWrapper({ title: deck.title, lang: deck.lang, src }), {
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": CACHE, "content-security-policy": wrapperCsp(new URL(appUrl("")).origin) },
    });
  }
  const data = deck.kind === "slides" ? await loadDeckData(deck.id) : undefined;
  const { html } = buildDeck(firstSlide(deck.markdown), {
    meta: { title: deck.title, lang: deck.lang, theme: deck.theme },
    brand: { primary: m.org.brand.primary, secondary: m.org.brand.secondary },
    head: THUMB_HEAD,
    data,
    themeCss,
  });
  return new NextResponse(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": CACHE } });
}
