import { NextResponse, type NextRequest } from "next/server";
import { behindChinese, LANG_HEADER } from "@/lib/i18n/address";
import { PATH_HEADER, safeNext } from "@/lib/next-path";

/**
 * Tells the signed-in pages their own address: a layout or a helper cannot read it, and sign-in has to return to it. Next
 * runs some actions under the address of another page. Such a request comes through here twice, and the first time counts.
 * A studio that is sent to sign in saves once more on its way out, from /login: that counts as the page to return to.
 * A Chinese address (/zh) is answered by the page behind it, told which language it is in.
 */
export function proxy(request: NextRequest) {
  const { pathname, search, searchParams } = request.nextUrl;
  const headers = new Headers(request.headers);
  const page = behindChinese(pathname);
  if (page) {
    headers.set(LANG_HEADER, "zh");
    return NextResponse.rewrite(new URL(page + search, request.url), { request: { headers } });
  }
  if (!(headers.has("x-action-forwarded") && headers.has(PATH_HEADER))) headers.set(PATH_HEADER, pathname === "/login" ? safeNext(searchParams.get("next")) : pathname + search);
  const response = NextResponse.next({ request: { headers } });
  // The same address may open a draft, redirect to a publication or be unavailable on the next request.
  if (/^\/(slides|pages)\/[^/]+\/?$/.test(pathname)) response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = {
  matcher: [
    "/zh", "/zh/guides/:slug", "/zh/privacy", "/zh/terms",
    "/home/:path*", "/dashboard/:path*", "/knowledge/:path*", "/settings/:path*", "/slides/:path*", "/pages/:path*",
    { source: "/login", has: [{ type: "header", key: "next-action" }] },
  ],
};
