import { NextResponse, type NextRequest } from "next/server";
import { PATH_HEADER, safeNext } from "@/lib/next-path";

/**
 * Tells the signed-in pages their own address: a layout or a helper cannot read it, and sign-in has to return to it. Next
 * runs some actions under the address of another page. Such a request comes through here twice, and the first time counts.
 * A studio that is sent to sign in saves once more on its way out, from /login: that counts as the page to return to.
 */
export function proxy(request: NextRequest) {
  const { pathname, search, searchParams } = request.nextUrl;
  const headers = new Headers(request.headers);
  if (!(headers.has("x-action-forwarded") && headers.has(PATH_HEADER))) headers.set(PATH_HEADER, pathname === "/login" ? safeNext(searchParams.get("next")) : pathname + search);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: [
    "/home/:path*", "/dashboard/:path*", "/knowledge/:path*", "/settings/:path*", "/slides/:path*", "/pages/:path*",
    { source: "/login", has: [{ type: "header", key: "next-action" }] },
  ],
};
