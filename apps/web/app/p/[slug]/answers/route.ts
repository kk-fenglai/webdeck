import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { and, count, eq, gte } from "drizzle-orm";
import { db } from "@/lib/db";
import { pageResponses } from "@/lib/db/schema";
import { loadPublication } from "@/lib/publish";
import { closedReason, readerGate } from "@/lib/gate";
import { parseQuestions, parseSubmission } from "@/lib/pages/survey";
import { appUrl, shareUrl } from "@/lib/urls";

export const dynamic = "force-dynamic";

const MAX_BODY = 16 * 1024;
const RATE_WINDOW_MS = 10 * 60_000;
/** Colleagues and people in one training room share an address. */
const RATE_MAX = 100;
/** Every submission is kept, so a page stops taking answers here to stay inside the free database plan. */
const PAGE_MAX = 2000;

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

const enc = new TextEncoder();

async function ipHash(headers: Headers): Promise<string> {
  const ip = headers.get("x-forwarded-for")?.split(",")[0].trim() || headers.get("x-real-ip")?.trim() || "unknown";
  const key = await crypto.subtle.importKey("raw", enc.encode(process.env.AUTH_SECRET ?? ""), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(ip)));
  return Array.from(sig.slice(0, 12), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * A reader's answers to a published free page, posted by the reader page's wrapper (same origin, so the link's gate
 * cookies, path /p/<slug>, come along). Error codes: closed (no live page link, or its gate not passed), invalid / name /
 * empty (bad submission), rate (too many from this address), full (the page's cap).
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(appUrl("")).origin && origin !== new URL(shareUrl("x")).origin) return json({ error: "closed" }, 403);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return json({ error: "invalid" }, 400);
  const text = await req.text();
  if (enc.encode(text).length > MAX_BODY) return json({ error: "invalid" }, 400);

  const { slug } = await ctx.params;
  const row = await loadPublication(slug);
  if (!row || row.deck.kind !== "page") return json({ error: "closed" }, 404);
  if (closedReason(row.pub)) return json({ error: "closed" }, 410);
  const jar = await cookies();
  if ((await readerGate(slug, row.pub, (name) => jar.get(name)?.value)).blocked) return json({ error: "closed" }, 401);

  let body: unknown;
  try { body = JSON.parse(text); } catch { return json({ error: "invalid" }, 400); }
  const sub = parseSubmission(body, parseQuestions(row.html));
  if (!sub.ok) return json({ error: sub.error }, 400);

  const hash = await ipHash(req.headers);
  const deckId = row.deck.id;
  const [[recent], [total]] = await Promise.all([
    db.select({ n: count() }).from(pageResponses)
      .where(and(eq(pageResponses.deckId, deckId), eq(pageResponses.ipHash, hash), gte(pageResponses.createdAt, new Date(Date.now() - RATE_WINDOW_MS)))),
    db.select({ n: count() }).from(pageResponses).where(eq(pageResponses.deckId, deckId)),
  ]);
  if (recent.n >= RATE_MAX) return json({ error: "rate" }, 429);
  if (total.n >= PAGE_MAX) return json({ error: "full" }, 429);
  await db.insert(pageResponses).values({ deckId, version: row.pub.version, name: sub.name, answers: sub.answers, ipHash: hash });
  return json({ ok: true });
}
