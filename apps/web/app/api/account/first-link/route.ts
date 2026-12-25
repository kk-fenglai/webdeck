import type { NextRequest } from "next/server";
import { signsIn } from "@/lib/auth";
import { canBeUsed, handOver, needsNewPassword } from "@/lib/first-link";
import { newPasswordPage } from "@/lib/first-link-page";
import { loginUrl, safeNext } from "@/lib/next-path";
import { PASSWORD_MIN } from "@/lib/password";
import { forgetTries } from "@/lib/password-tries";

const to = (location: string) => new Response(null, { status: 303, headers: { location, "cache-control": "private, no-store", "referrer-policy": "no-referrer" } });

/** The button of the page in lib/first-link.ts. */
export async function POST(req: NextRequest) {
  const form = await req.formData().catch(() => null), field = (name: string) => String(form?.get(name) ?? "");
  const link = { email: field("email"), token: field("token") }, next = safeNext(field("next")), password = field("password");
  if (await canBeUsed(link) && await needsNewPassword(link.email)) {
    if (password.length < PASSWORD_MIN) return newPasswordPage(link, next, "密码至少 {n} 位。");
    if (password !== field("confirm")) return newPasswordPage(link, next, "两次输入的密码不一致。");
    if (await handOver(link, password)) {
      // whoever is here may have tried the earlier password too often a moment ago
      await forgetTries({ door: "account", id: link.email, headers: req.headers });
      return to(await signsIn(link.email, password) ? next : loginUrl(next, { pw: "changed" }));
    }
  }
  // pressed twice: the first press may have set this very password
  const settled = !!link.email && !!password && !(await needsNewPassword(link.email)) && await signsIn(link.email, password);
  return to(settled ? next : loginUrl(next, { mode: "link", error: "1" }));
}
