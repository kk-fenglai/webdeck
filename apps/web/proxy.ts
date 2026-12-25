import { NextResponse, type NextRequest } from "next/server";
import { PATH_HEADER } from "@/lib/next-path";

/**
 * Tells the signed-in pages their own address: a layout or a helper cannot read it, and sign-in has to return to it. Next
 * runs some actions under the address of another page. Such a request comes through here twice, and the first time counts.
 */
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  if (!(headers.has("x-action-forwarded") && headers.has(PATH_HEADER))) headers.set(PATH_HEADER, request.nextUrl.pathname + request.nextUrl.search);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/home/:path*", "/dashboard/:path*", "/knowledge/:path*", "/settings/:path*", "/slides/:path*", "/pages/:path*"],
};
