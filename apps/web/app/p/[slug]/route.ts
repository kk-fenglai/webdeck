import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { trackerScript } from "@webdeck/deck";
import { senderOf } from "@/lib/author";
import { loadPublication } from "@/lib/publish";
import { framingPage, ownPage } from "@/lib/html-response";
import { slidesPage } from "@/lib/reader-page";
import { slidesReaderCsp } from "@/lib/slides/frame";
import { htmlLang } from "@/lib/content-lang";
import { gateToken, verifyPassword } from "@/lib/crypto";
import { closedReason, emailGate, isEmail, passwordGate, readerGate, unavailable } from "@/lib/gate";
import { auth } from "@/lib/auth";
import { tryPassword, waitFor } from "@/lib/password-tries";
import { isMemberOf } from "@/lib/tenant";
import { pageDocUrl } from "@/lib/pages/doc";
import { frameWrapper, keepsInBrowser, wrapperCsp } from "@/lib/pages/frame";
import { signVisitToken } from "@/lib/pages/image-url";
import { parseQuestions } from "@/lib/pages/survey";
import { pagePrivacyNote } from "@/lib/privacy-note";
import { pageShareMeta } from "@/lib/public-html";
import { appUrl, shareUrl } from "@/lib/urls";

export const dynamic = "force-dynamic";

/** How long a reader's page document link works; the reader gets a fresh one on every load. */
const DOC_TTL = 24 * 60 * 60_000;
/** How long a reader who passed the gates stays in, and how long a page left open goes on recording its visit. */
const READ_DAYS = 30;

const HEADERS = { "cache-control": "private, no-store", "x-robots-tag": "noindex" };
const notice = (body: string, status: number) => ownPage(body, { status, headers: HEADERS });

export async function GET(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  const row = await loadPublication(slug);
  if (!row) return notice(unavailable({ company: null, reason: "missing" }), 404);
  const { pub, deck, org, title } = row;
  const company = senderOf(org);
  const brand = org.brand.primary;
  const closed = closedReason(pub);
  if (closed) return notice(unavailable({ company, brand, reason: closed, kind: deck.kind }), 410);

  const jar = await cookies();
  const q = req.nextUrl.searchParams;
  const gate = await readerGate(slug, pub, (name) => jar.get(name)?.value);
  if (gate.blocked) {
    const opts = { company, brand, kind: deck.kind };
    // also for someone who opens the link anew: the wait is the network's, not this window's
    const wait = gate.blocked === "password" ? await waitFor({ door: "link", id: slug, headers: req.headers }) : null;
    if (wait) return notice(passwordGate({ ...opts, wait }), 429);
    return notice(gate.blocked === "password" ? passwordGate({ ...opts, error: q.get("e") === "pw" }) : emailGate({ ...opts, title, error: q.get("e") === "em" }), 401);
  }
  const { email } = gate;

  // owner / team views are never counted (PRD 5.6)
  let owner = false;
  const session = await auth().catch(() => null);
  if (session?.user?.id) owner = await isMemberOf(session.user.id, org.id);
  const visit = owner ? null : await signVisitToken(pub.id, Date.now() + READ_DAYS * 24 * 60 * 60_000);

  if (deck.kind === "page") {
    const zh = deck.lang.startsWith("zh"), lang = htmlLang(row.html) ?? deck.lang;
    const tracker = trackerScript({
      endpoint: `/p/${slug}/visit`, visit, version: pub.version, pollUrl: `/api/p/${slug}/version`,
      labels: zh ? { updated: "页面已更新", reload: "刷新" } : { updated: "This page was updated", reload: "Reload" },
    });
    const src = await pageDocUrl(pub.versionId, false, DOC_TTL, pub.id);
    const note = pagePrivacyNote({ lang, email: !!email, questions: parseQuestions(row.html).length > 0, keeps: keepsInBrowser(row.html) });
    const og = pageShareMeta({ title, company: row.company, url: shareUrl(slug) });
    return framingPage(frameWrapper({ title, lang, src, ttlMs: DOC_TTL, head: `${og}\n${tracker}`, answersUrl: `/p/${slug}/answers`, storeKey: deck.id, note }), wrapperCsp(new URL(appUrl("")).origin), {
      headers: { ...HEADERS, "x-webdeck-version": String(pub.version), "x-webdeck-owner": owner ? "1" : "0", vary: "cookie" },
    });
  }

  const { html: out, lang, available } = await slidesPage(row, {
    want: { param: q.get("lang"), cookie: jar.get(`wd_l_${slug}`)?.value, header: req.headers.get("accept-language") }, email, visit,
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
  const cookie = { path: `/p/${slug}`, httpOnly: true, sameSite: "lax" as const, secure: req.nextUrl.protocol === "https:", maxAge: 60 * 60 * 24 * READ_DAYS };
  if (kind === "password" && row.pub.passwordHash) {
    const pw = String(form.get("password") ?? "");
    const { passwordHash } = row.pub;
    if (await tryPassword({ door: "link", id: slug, headers: req.headers }, () => verifyPassword(pw, passwordHash)) === "right") { res.cookies.set(`wd_g_${slug}`, await gateToken(slug, passwordHash), cookie); return res; }
    return NextResponse.redirect(new URL(`/p/${slug}?e=pw`, req.url), 303);
  }
  if (kind === "email") {
    const em = String(form.get("email") ?? "").trim().toLowerCase();
    if (isEmail(em)) { res.cookies.set(`wd_e_${slug}`, em, cookie); return res; }
    return NextResponse.redirect(new URL(`/p/${slug}?e=em`, req.url), 303);
  }
  return res;
}
