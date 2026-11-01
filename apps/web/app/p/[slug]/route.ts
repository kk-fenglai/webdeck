import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { trackerScript } from "@webdeck/deck";
import { loadPublication } from "@/lib/publish";
import { gateToken, verifyPassword } from "@/lib/crypto";
import { emailGate, passwordGate, unavailable } from "@/lib/gate";
import { auth } from "@/lib/auth";
import { isMemberOf } from "@/lib/tenant";

export const dynamic = "force-dynamic";

const html = (body: string, status = 200, extra: Record<string, string> = {}) =>
  new NextResponse(body, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", "x-robots-tag": "noindex", ...extra } });

export async function GET(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  const row = await loadPublication(slug);
  if (!row) return html(unavailable({ company: "WebDeck", reason: "missing" }), 404);
  const { pub, deck, org } = row;
  const company = org.brand.companyName || org.name;
  const brand = org.brand.primary;
  if (pub.revokedAt) return html(unavailable({ company, brand, reason: "revoked" }), 410);
  if (pub.expiresAt && pub.expiresAt < new Date()) return html(unavailable({ company, brand, reason: "expired" }), 410);

  const jar = await cookies();
  const q = req.nextUrl.searchParams;
  if (pub.passwordHash) {
    const ok = jar.get(`wd_g_${slug}`)?.value === (await gateToken(slug, pub.passwordHash));
    if (!ok) return html(passwordGate({ title: deck.title, company, brand, error: q.get("e") === "pw" }), 401);
  }
  let email: string | null = null;
  if (pub.requireEmail) {
    email = jar.get(`wd_e_${slug}`)?.value ?? null;
    if (!email) return html(emailGate({ title: deck.title, company, brand, error: q.get("e") === "em" }), 401);
  }

  // owner / team views are never counted (PRD 5.6)
  let owner = false;
  const session = await auth().catch(() => null);
  if (session?.user?.id) owner = await isMemberOf(session.user.id, org.id);

  const tracker = trackerScript({
    endpoint: "/api/t", slug, version: pub.version, owner,
    pollUrl: `/api/p/${slug}/version`,
    labels: deck.lang.startsWith("zh") ? { updated: "方案已更新", reload: "刷新" } : { updated: "This proposal was updated", reload: "Reload" },
    email: email ?? undefined,
  });
  const out = row.html.replace("</body>", `${tracker}\n</body>`);
  return html(out, 200, { "x-webdeck-version": String(pub.version), "x-webdeck-owner": owner ? "1" : "0" });
}

/** Gate submissions (password / email). Sets a cookie and redirects back to GET. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  const row = await loadPublication(slug);
  if (!row || row.pub.revokedAt) return NextResponse.redirect(new URL(`/p/${slug}`, req.url), 303);
  const form = await req.formData();
  const kind = String(form.get("kind") ?? "");
  const res = NextResponse.redirect(new URL(`/p/${slug}`, req.url), 303);
  const cookie = { path: `/p/${slug}`, httpOnly: true, sameSite: "lax" as const, secure: req.nextUrl.protocol === "https:", maxAge: 60 * 60 * 24 * 30 };
  if (kind === "password" && row.pub.passwordHash) {
    const pw = String(form.get("password") ?? "");
    if (await verifyPassword(pw, row.pub.passwordHash)) { res.cookies.set(`wd_g_${slug}`, await gateToken(slug, row.pub.passwordHash), cookie); return res; }
    return NextResponse.redirect(new URL(`/p/${slug}?e=pw`, req.url), 303);
  }
  if (kind === "email") {
    const em = String(form.get("email") ?? "").trim().toLowerCase();
    if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) { res.cookies.set(`wd_e_${slug}`, em, cookie); return res; }
    return NextResponse.redirect(new URL(`/p/${slug}?e=em`, req.url), 303);
  }
  return res;
}
