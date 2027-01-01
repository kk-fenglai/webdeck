import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import NextAuth, { AuthError, CredentialsSignin } from "next-auth";
import Resend from "next-auth/providers/resend";
import Credentials from "next-auth/providers/credentials";
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users, accounts, sessions, verificationTokens } from "@/lib/db/schema";
import { mailFrom, sendEmail } from "@/lib/email";
import { mailHtml, mailLink } from "@/lib/markup";
import type { OwnUrl } from "@/lib/urls";
import { logFailure, printWithoutContent, withCode } from "@/lib/errors";
import { verifyUserPassword } from "@/lib/password";
import { isSuspended } from "@/lib/account-status";
import { needsNewPassword } from "@/lib/first-link";
import { arrive, TRIP_COOKIE, TRIP_SECONDS, tripFor } from "@/lib/oauth/callback";
import { authJsProviders, providerOf, PROVIDERS, round, type Link, type Provider } from "@/lib/oauth/providers";
import { accountDoor, tryPassword } from "@/lib/password-tries";

declare module "next-auth" {
  interface User { sessionVersion?: number | null }
  /** The version its sign-in was made at. Whether that still counts is for currentUser to say. */
  interface Session { sessionVersion?: number; loginId?: string }
}

// Auth.js prints an error's SQL, email address and token, and so does Next.js for one that nobody caught. Both print only its kind and place.
printWithoutContent(AuthError, "AuthError");

/** Too many wrong passwords. Auth.js passes it on to whoever called signIn. */
export class MustWait extends CredentialsSignin {
  code = "too-many-tries";
  constructor(public minutes: number) { super(); }
}

/** Suspended account after proving its password. Auth.js passes it on to whoever called signIn. */
export class AccountSuspended extends CredentialsSignin {
  code = "account-suspended";
}

const adapter = DrizzleAdapter(db, { usersTable: users, accountsTable: accounts, sessionsTable: sessions, verificationTokensTable: verificationTokens });

export const { handlers, auth, signIn, signOut } = NextAuth({
  // A link that has to wait for a new password signs nobody in here, whichever way it comes, and stays unused (lib/first-link.ts).
  // Auth.js would add a provider to whoever the cookie names, even one whose sign-in is over. It is told of nobody and adds nothing: lib/oauth does.
  adapter: { ...adapter, getUser: async () => null, createUser: (user) => { if (round.getStore()) throw new Error("only lib/oauth/accounts makes accounts for a provider"); return adapter.createUser!(user); }, linkAccount: () => { throw new Error("only lib/oauth/accounts links accounts"); }, useVerificationToken: async (link) => (await needsNewPassword(link.identifier)) ? null : adapter.useVerificationToken!(link) },
  // Credentials login only works with JWT sessions; magic links keep working through the adapter.
  session: { strategy: "jwt" },
  pages: { signIn: "/login", verifyRequest: "/login?sent=1", error: "/login?error=1" },
  providers: [
    ...authJsProviders(),
    Credentials({
      id: "password",
      name: "邮箱密码",
      credentials: { email: {}, password: {} },
      async authorize(creds, request) {
        const email = String(creds?.email ?? "").trim().toLowerCase();
        const password = String(creds?.password ?? "");
        if (!email || !password) return null;
        const [u] = await db.select().from(users).where(eq(users.email, email)).limit(1);
        const tried = await tryPassword(accountDoor(email, u?.sessionVersion, request.headers), async () => !!u && verifyUserPassword(password, u.passwordHash));
        if (typeof tried === "object") throw new MustWait(tried.wait);
        if (tried === "wrong") return null;
        if (isSuspended(u)) throw new AccountSuspended();
        return { id: u.id, email: u.email, name: u.name, sessionVersion: u.sessionVersion };
      },
    }),
    Resend({
      from: mailFrom(),
      apiKey: process.env.RESEND_API_KEY ?? "missing",
      sendVerificationRequest({ identifier, url }) {
        const host = new URL(url).host;
        const failed = (unsure: boolean) => (why: string) => { throw Object.assign(withCode(new AuthError("the sign-in mail was not sent, or may not have been"), why), { unsure }); };
        const sending = sendEmail({
          to: identifier,
          subject: `登录 Allpage（${host}）`,
          // theme-lint:off — sign-in email HTML, not workspace UI
          html: mailHtml`<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;padding:24px">
            <p style="font-size:14px;color:#555">Allpage</p>
            <h2 style="font-weight:500">点击下面的按钮登录</h2>
            <p>${mailLink(url as OwnUrl, "display:inline-block;background:#111;color:#fff;padding:12px 20px;border-radius:99px;text-decoration:none", `登录 ${host}`)}</p>
            <p style="font-size:13px;color:#777">链接 24 小时内有效。如果不是你本人操作，忽略这封邮件即可。</p>
          </div>`,
          // theme-lint:on
          text: `登录 Allpage：${url}`,
        }, { sent: () => {}, notSent: failed(false), unsure: failed(true) });
        // Auth.js starts waiting for this only after other work; a failure before that would count as unhandled, which can end the process.
        sending.catch(() => {});
        return sending;
      },
    }),
  ],
  callbacks: {
    async signIn({ account, profile, user, email: mailStep }) {
      const by = providerOf(account?.provider);
      if (by) return arrive(by, profile);
      if (account?.provider === "resend") {
        const addr = user?.email?.trim().toLowerCase();
        if (addr) {
          const [u] = await db.select({ suspendedAt: users.suspendedAt }).from(users).where(eq(users.email, addr)).limit(1);
          if (isSuspended(u)) return mailStep?.verificationRequest ? "/login?sent=1" : "/login?error=suspended";
        }
      }
      return true;
    },
    // `user` is there only when someone signs in. Anyone holding a cookie can have it renewed, so a renewal keeps the version it came with.
    jwt({ token, user }) {
      if (user?.id) {
        token.sub = user.id;
        token.sessionVersion = user.sessionVersion ?? 0;
        token.loginId = randomUUID();
      }
      return token;
    },
    session({ session, token }) {
      if (token.sub) session.user.id = token.sub;
      // cookies made before there were versions have none
      session.sessionVersion = typeof token.sessionVersion === "number" ? token.sessionVersion : 0;
      session.loginId = typeof token.loginId === "string" ? token.loginId : typeof token.jti === "string" ? token.jti : "";
      return session;
    },
  },
  events: {
    async signOut() {
      try {
        const jar = await cookies();
        if (jar.get("site_admin_2fa")?.value) jar.delete("site_admin_2fa");
      } catch {
        // Outside mutable cookie context; loginId binding still invalidates old 2FA cookies on next sign-in.
      }
    },
  },
  trustHost: true,
  logger: { error: (e) => logFailure("sign-in", e) },
});

/** Signs this browser in with a password that was just set; false when that did not work. The password is set by then, so nothing here may throw. */
export async function signsIn(email: string, password: string): Promise<boolean> {
  const there = "/settings/account";
  try {
    // Auth.js throws some failures and answers others with the address of another page
    return new URL(await signIn("password", { email, password, redirectTo: there, redirect: false })).pathname === there;
  } catch (e) {
    if (!(e instanceof AuthError)) logFailure("sign-in", e); // Auth.js has logged its own
    return false;
  }
}

/** The provider's own page, for someone who is to come back to `next`, signed in or, with `link`, with the provider added. Null when it cannot be reached. */
export async function toProvider(by: Provider, next: string, link: Link | null = null): Promise<URL | null> {
  const { authJs, origin } = PROVIDERS[by];
  const to = await signIn(authJs, { redirectTo: next, redirect: false }).catch((e) => {
    if (!(e instanceof AuthError)) logFailure("sign-in", e); // Auth.js has logged its own
    return "";
  });
  const page = URL.parse(to);
  if (page?.origin !== origin) return null;
  (await cookies()).set(TRIP_COOKIE, await tripFor(by, page, link), { path: "/api/auth", maxAge: TRIP_SECONDS, sameSite: "lax", httpOnly: true, secure: page.searchParams.get("redirect_uri")?.startsWith("https:") });
  return page;
}
