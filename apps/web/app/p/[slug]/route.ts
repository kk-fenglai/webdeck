import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { trackerScript } from "@webdeck/deck";
import { loadPublication } from "@/lib/publish";
import { framingPage, ownPage } from "@/lib/html-response";
import { slidesPage } from "@/lib/reader-page";
import { slidesReaderCsp } from "@/lib/slides/frame";
import { htmlLang } from "@/lib/content-lang";
import { gateToken, verifyPassword } from "@/lib/crypto";
import { closedReason, emailGate, passwordGate, readerGate, unavailable } from "@/lib/gate";
import { auth } from "@/lib/auth";
import { isMemberOf } from "@/lib/tenant";
import { pageDocUrl } from "@/lib/pages/doc";
import { frameWrapper, wrapperCsp } from "@/lib/pages/frame";
import { parseQuestions } from "@/lib/pages/survey";
import { pagePrivacyNote } from "@/lib/privacy-note";
import { appUrl } from "@/lib/urls";

export const dynamic = "force-dynamic";

/** How long a reader's page document link works; the reader gets a fresh one on every load. */
const DOC_TTL = 24 * 60 * 60_000;

const HEADERS = { "cache-control": "private, no-store", "x-robots-tag": "noindex" };
const notice = (body: string, status: number) => ownPage(body, { status, headers: HEADERS });

export async function GET(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  const row = await loadPublication(slug);
  if (!row) return notice(unavailable({ company: "WebDeck", reason: "missing" }), 404);
  const { pub, deck, org, title } = row;
  const company = org.brand.companyName || org.name;
  const brand = org.brand.primary;
  const closed = closedReason(pub);
  if (closed) return notice(unavailable({ company, brand, reason: closed, kind: deck.kind }), 410);

  const jar = await cookies();
  const q = req.nextUrl.searchParams;
  const gate = await readerGate(slug, pub, (name) => jar.get(name)?.value);
  if (gate.blocked) {
    const opts = { company, brand, kind: deck.kind };
    return notice(gate.blocked === "password" ? passwordGate({ ...opts, error: q.get("e") === "pw" }) : emailGate({ ...opts, title, error: q.get("e") === "em" }), 401);
  }
  const { email } = gate;

  // owner / team views are never counted (PRD 5.6)
  let owner = false;
  const session = await auth().catch(() => null);
  if (session?.user?.id) owner = await isMemberOf(session.user.id, org.id);

  if (deck.kind === "page") {
    const zh = deck.lang.startsWith("zh");
    const tracker = trackerScript({
      endpoint: "/api/t", slug, version: pub.version, owner, pollUrl: `/api/p/${slug}/version`,
      labels: zh ? { updated: "页面已更新", reload: "刷新" } : { updated: "This page was updated", reload: "Reload" },
      email: email ?? undefined,
    });
    const src = await pageDocUrl(pub.versionId, false, DOC_TTL, pub.id);
    const note = pagePrivacyNote({ lang: htmlLang(row.html) ?? deck.lang, email: !!email, questions: parseQuestions(row.html).length > 0 });
    return framingPage(frameWrapper({ title, lang: deck.lang, src, head: tracker, answersUrl: `/p/${slug}/answers`, note }), wrapperCsp(new URL(appUrl("")).origin), {
      headers: { ...HEADERS, "x-webdeck-version": String(pub.version), "x-webdeck-owner": owner ? "1" : "0", vary: "cookie" },
    });
  }

  const { html: out, lang, available } = await slidesPage(row, {
    want: { param: q.get("lang"), cookie: jar.get(`wd_l_${slug}`)?.value, header: req.headers.get("accept-language") }, email, owner,
  });
  const page = framingPage(out, slidesReaderCsp, {
    headers: { ...HEADERS, "x-webdeck-version": String(pub.version), "x-webdeck-owner": owner ? "1" : "0", "x-webdeck-lang": lang, vary: "accept-language, cookie" },
  });
  const res = new NextResponse(page.body, page);
  if (q.get("lang") && available.includes(q.get("lang")!)) res.cookies.set(`wd_l_${slug}`, lang, { path: `/p/${slug}`, maxAge: 60 * 60 * 24 * 90, sameSite: "lax" });
  return res;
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
