import { NextResponse, type NextRequest } from "next/server";
import { and, eq, ne } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { sendEmail } from "@/lib/email";
import { logFailure, withCode } from "@/lib/errors";
import { appUrl } from "@/lib/urls";
import { checkEmailChange, hashEmailToken } from "@/lib/account";

export const dynamic = "force-dynamic";

const back = (result: string) => NextResponse.redirect(appUrl(`/settings/account?em=${result}`));

/** The link in the confirmation email. Works in any browser: the token alone says whose change it is. */
export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") ?? "";
  if (!token) return back("invalid");
  const [u] = await db.select().from(users).where(eq(users.pendingEmailHash, hashEmailToken(token))).limit(1);
  const check = checkEmailChange(u, new Date());
  if (check !== "ok") return back(check);

  const email = u.pendingEmail!;
  const [taken] = await db.select({ id: users.id }).from(users).where(and(eq(users.email, email), ne(users.id, u.id))).limit(1);
  const clear = { pendingEmail: null, pendingEmailHash: null, pendingEmailExpires: null };
  if (taken) {
    await db.update(users).set(clear).where(eq(users.id, u.id));
    return back("taken");
  }
  await db.update(users).set({ ...clear, email, emailVerified: new Date() }).where(eq(users.id, u.id));
  if (u.email) {
    const log = (why: string) => logFailure("notice to the old sign-in address", withCode(new Error("not sent, or may not have been"), why));
    await sendEmail({
      to: u.email,
      subject: "你的 WebDeck 登录邮箱已修改",
      text: `你的 WebDeck 登录邮箱已改为 ${email}。以后请用新邮箱登录。如果不是你本人操作，请立即联系你们公司的 WebDeck 管理员。`,
      // theme-lint:off — email HTML, not workspace UI
      html: `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;padding:24px"><p>你的 WebDeck 登录邮箱已改为 <b>${email}</b>。以后请用新邮箱登录。</p><p style="font-size:13px;color:#777">如果不是你本人操作，请立即联系你们公司的 WebDeck 管理员。</p></div>`,
      // theme-lint:on
    }, { sent: () => {}, notSent: log, unsure: log });
  }
  return back("changed");
}
