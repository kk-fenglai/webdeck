import type { NextRequest } from "next/server";
import { and, eq, ne } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { sendEmail } from "@/lib/email";
import { mailHtml } from "@/lib/markup";
import { alreadyTaken, logMail } from "@/lib/errors";
import { checkEmailChange, hashEmailToken } from "@/lib/account";
import { activeUser, isSuspended } from "@/lib/account-status";
import { confirmEmailPage } from "@/lib/confirm-email";

export const dynamic = "force-dynamic";

/** What a token would change. It alone says whose change it is, so the link works in any browser. */
async function find(token: string) {
  if (!token) return { state: "invalid" } as const;
  const [u] = await db.select().from(users).where(eq(users.pendingEmailHash, hashEmailToken(token))).limit(1);
  if (isSuspended(u)) return { state: "invalid" } as const;
  const state = checkEmailChange(u, new Date());
  if (state !== "ok") return { state } as const;
  const email = u.pendingEmail!;
  const [taken] = await db.select({ id: users.id }).from(users).where(and(eq(users.email, email), ne(users.id, u.id))).limit(1);
  return taken ? { state: "taken" } as const : { state, email, token, user: u } as const;
}

/** The link in the confirmation email. Mail scanners open it too, so it only shows what the button would change. */
export async function GET(req: NextRequest) {
  return confirmEmailPage(await find(req.nextUrl.searchParams.get("token") ?? ""));
}

export async function POST(req: NextRequest) {
  const form = await req.formData().catch(() => null);
  const token = String(form?.get("token") ?? "");
  const found = await find(token);
  if (found.state !== "ok") return confirmEmailPage(found);

  const { user: u, email } = found;
  // The hash stays, so that the link can still say it was used. Pressing a button in a mail that somebody else asked for does not
  // make their password this mailbox's: that is for the first sign-in link to settle (lib/first-link.ts).
  const changed = await db.update(users).set({ email, emailVerified: null, pendingEmail: null, pendingEmailExpires: null })
    .where(and(eq(users.id, u.id), eq(users.pendingEmailHash, hashEmailToken(token)), eq(users.pendingEmail, email), activeUser)).returning()
    .catch((e) => { if (alreadyTaken(e, "users_email_unique")) return null; throw e; });
  if (!changed) return confirmEmailPage({ state: "taken" }); // since it was looked up
  if (!changed.length) return confirmEmailPage(await find(token)); // pressed twice at once, or called off meanwhile
  if (u.email) {
    const log = (why: string) => logMail("notice to the old sign-in address", why);
    await sendEmail({
      to: u.email,
      subject: "你的 Allpage 登录邮箱已修改",
      text: `你的 Allpage 登录邮箱已改为 ${email}。以后请用新邮箱登录。如果不是你本人操作，请立即联系你们公司的 Allpage 管理员。`,
      // theme-lint:off — email HTML, not workspace UI
      html: mailHtml`<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;padding:24px"><p>你的 Allpage 登录邮箱已改为 <b>${email}</b>。以后请用新邮箱登录。</p><p style="font-size:13px;color:#777">如果不是你本人操作，请立即联系你们公司的 Allpage 管理员。</p></div>`,
      // theme-lint:on
    }, { sent: () => {}, notSent: log, unsure: log });
  }
  return confirmEmailPage({ state: "changed" });
}
