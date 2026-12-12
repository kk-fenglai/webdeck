import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { buildDeck, splitSlides } from "@webdeck/deck";
import { db } from "@/lib/db";
import { decks } from "@/lib/db/schema";
import { spaceKind } from "@/lib/kinds";
import { requireMembership } from "@/lib/tenant";
import { levelFor } from "@/lib/reports/permissions";
import { loadDeckData } from "@/lib/reports/store";

export const dynamic = "force-dynamic";

const THUMB_HEAD = '<meta name="webdeck:mode" content="present"><style>.wd-counter,.wd-progress{display:none!important}body.wd-present .slide{box-shadow:none}</style>\n';

function firstSlide(markdown: string): string {
  const fm = markdown.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n/);
  const head = fm ? fm[0] : "";
  return head + (splitSlides(markdown.slice(head.length))[0] ?? "");
}

/** The first slide of a project as a standalone page, for the /home card thumbnails. Same access as opening the project. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const m = await requireMembership();
  const { id } = await ctx.params;
  const [deck] = await db.select().from(decks).where(and(eq(decks.id, id), eq(decks.orgId, m.org.id))).limit(1);
  if (!deck) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (spaceKind(deck.kind) && !(await levelFor(m.user.id, m.org.id, deck))) return NextResponse.json({ error: "not found" }, { status: 404 });
  const data = deck.kind === "report" ? await loadDeckData(deck.id) : undefined;
  const { html } = buildDeck(firstSlide(deck.kind === "page" ? "" : deck.markdown), {
    meta: { title: deck.title, lang: deck.lang, theme: deck.theme },
    brand: { primary: m.org.brand.primary, secondary: m.org.brand.secondary },
    head: THUMB_HEAD,
    data,
  });
  return new NextResponse(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, max-age=300" } });
}
