import NextAuth from "next-auth";
import Resend from "next-auth/providers/resend";
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { db } from "@/lib/db";
import { users, accounts, sessions, verificationTokens } from "@/lib/db/schema";
import { sendEmail } from "@/lib/email";

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: DrizzleAdapter(db, { usersTable: users, accountsTable: accounts, sessionsTable: sessions, verificationTokensTable: verificationTokens }),
  session: { strategy: "database" },
  pages: { signIn: "/login", verifyRequest: "/login?sent=1", error: "/login?error=1" },
  providers: [
    Resend({
      from: process.env.EMAIL_FROM ?? "WebDeck <onboarding@resend.dev>",
      apiKey: process.env.RESEND_API_KEY ?? "missing",
      async sendVerificationRequest({ identifier, url }) {
        const host = new URL(url).host;
        await sendEmail({
          to: identifier,
          subject: `登录 WebDeck（${host}）`,
          html: `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;padding:24px">
            <p style="font-size:14px;color:#555">WebDeck</p>
            <h2 style="font-weight:500">点击下面的按钮登录</h2>
            <p><a href="${url}" style="display:inline-block;background:#111;color:#fff;padding:12px 20px;border-radius:99px;text-decoration:none">登录 ${host}</a></p>
            <p style="font-size:13px;color:#777">链接 24 小时内有效。如果不是你本人操作，忽略这封邮件即可。</p>
          </div>`,
          text: `登录 WebDeck：${url}`,
        });
      },
    }),
  ],
  callbacks: {
    session({ session, user }) {
      session.user.id = user.id;
      return session;
    },
  },
  trustHost: true,
});
