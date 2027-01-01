import { createHash, createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { and, eq, lt, lte, or, sql } from "drizzle-orm";
import { clientIp } from "@/lib/client-ip";
import { keyedHash } from "@/lib/crypto";
import { db, withTransaction } from "@/lib/db";
import { rateLimits, verificationTokens } from "@/lib/db/schema";
import { sendEmail } from "@/lib/email";
import { filled } from "@/lib/env";
import { logFailure } from "@/lib/errors";
import { mailHtml } from "@/lib/markup";
import { currentUserSession } from "@/lib/tenant";

export const SITE_ADMIN_COOKIE = "site_admin_2fa";
export const OTP_TTL_MS = 10 * 60_000;
export const OTP_MAX_WRONG = 5;
export const SESSION_TTL_MS = 2 * 60 * 60_000;

const SEND_WINDOW_MS = 15 * 60_000;
const SEND_LIMIT_USER = 5;
const SEND_LIMIT_IP = 10;

export type SiteAdminUser = {
  id: string;
  email: string;
  name: string | null;
  sessionVersion: number;
  loginId: string;
};

export function siteAdminEmails(): Set<string> {
  const raw = filled(process.env.SITE_ADMIN_EMAILS);
  if (!raw) return new Set();
  const list = raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return new Set(list);
}

export function isSiteAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const allow = siteAdminEmails();
  if (allow.size === 0) return false;
  return allow.has(email.trim().toLowerCase());
}

/** Re-verifies Auth.js session, DB user + emailVerified + sessionVersion, and SITE_ADMIN_EMAILS on every call. */
export async function currentSiteAdminUser(): Promise<SiteAdminUser | null> {
  const current = await currentUserSession();
  if (!current) return null;
  const { user: u, loginId } = current;
  if (!u.email || !u.emailVerified || !loginId || !isSiteAdminEmail(u.email)) return null;
  return { id: u.id, email: u.email, name: u.name, sessionVersion: u.sessionVersion ?? 0, loginId };
}

function authSecret(): string | null {
  return filled(process.env.AUTH_SECRET) ?? null;
}

function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

function otpIdentifier(userId: string): string {
  return `site-admin-otp:${userId}`;
}

export function signSiteAdminCookie(userId: string, sessionVersion: number, loginId: string, now = new Date()): string {
  const secret = authSecret();
  if (!secret) throw new Error("AUTH_SECRET is required");
  if (!loginId) throw new Error("loginId is required");
  const payload = Buffer.from(
    JSON.stringify({ uid: userId, sv: sessionVersion, lid: loginId, exp: now.getTime() + SESSION_TTL_MS }),
    "utf8",
  ).toString("base64url");
  const sig = createHmac("sha256", secret).update(`site-admin-2fa:${payload}`).digest("hex");
  return `${payload}.${sig}`;
}

export function verifySiteAdminCookie(
  value: string | undefined | null,
  userId: string,
  sessionVersion: number,
  loginId: string,
  now = new Date(),
): boolean {
  const secret = authSecret();
  if (!secret || !value || !loginId) return false;
  const dot = value.indexOf(".");
  if (dot <= 0) return false;
  const payload = value.slice(0, dot);
  const sig = value.slice(dot + 1);
  if (!/^[0-9a-f]{64}$/.test(sig)) return false;
  const expected = createHmac("sha256", secret).update(`site-admin-2fa:${payload}`).digest("hex");
  const a = Buffer.from(sig, "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      uid?: unknown;
      sv?: unknown;
      lid?: unknown;
      exp?: unknown;
    };
    return (
      parsed.uid === userId &&
      parsed.sv === sessionVersion &&
      typeof parsed.lid === "string" &&
      parsed.lid === loginId &&
      typeof parsed.exp === "number" &&
      parsed.exp > now.getTime()
    );
  } catch {
    return false;
  }
}

export async function hasSiteAdmin2FA(user: Pick<SiteAdminUser, "id" | "sessionVersion" | "loginId">): Promise<boolean> {
  const value = (await cookies()).get(SITE_ADMIN_COOKIE)?.value;
  return verifySiteAdminCookie(value, user.id, user.sessionVersion, user.loginId);
}

export function siteAdminCookieOptions(headers?: Headers) {
  const proto = headers?.get("x-forwarded-proto");
  const secure =
    process.env.VERCEL === "1" ||
    proto === "https" ||
    Boolean(process.env.NEXT_PUBLIC_APP_URL?.startsWith("https:"));
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
    secure,
  };
}

export type SiteAdminApiAuth =
  | { status: 404 }
  | { status: 403; user: SiteAdminUser }
  | { status: 200; user: SiteAdminUser };

/** For data APIs: 404 for anyone not in SITE_ADMIN_EMAILS (including unauthenticated and space admins), 403 before 2FA. */
export async function requireSiteAdminApi(): Promise<SiteAdminApiAuth> {
  const user = await currentSiteAdminUser();
  if (!user) return { status: 404 };
  if (!(await hasSiteAdmin2FA(user))) return { status: 403, user };
  return { status: 200, user };
}

function networkOf(ip: string | null): string {
  if (!ip?.includes(":")) return ip ?? "unknown";
  const v4 = /^::ffff:([\d.]+)$/i.exec(ip)?.[1];
  if (v4) return v4;
  const [head, tail] = ip.split("%")[0].split("::").map((s) => s.split(":").filter(Boolean));
  const groups = tail ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail] : head;
  return groups.slice(0, 4).map((g) => g.toLowerCase().replace(/^0+(?=.)/, "")).join(":");
}

async function takeSendSlot(key: string, limit: number, now: Date): Promise<{ ok: true } | { ok: false; waitMinutes: number }> {
  const over = lte(rateLimits.windowStart, new Date(now.getTime() - SEND_WINDOW_MS));
  const [taken] = await db
    .insert(rateLimits)
    .values({ key, windowStart: now, count: 1 })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: {
        windowStart: sql`case when ${over} then excluded.window_start else ${rateLimits.windowStart} end`,
        count: sql`case when ${over} then 1 else ${rateLimits.count} + 1 end`,
      },
      setWhere: or(over, lt(rateLimits.count, limit)),
    })
    .returning();
  if (!taken) {
    const [full] = await db.select().from(rateLimits).where(eq(rateLimits.key, key));
    const waitMinutes = full ? Math.max(1, Math.ceil((full.windowStart.getTime() + SEND_WINDOW_MS - now.getTime()) / 60_000)) : 1;
    return { ok: false, waitMinutes };
  }
  return { ok: true };
}

export type SendOtpResult =
  | { ok: true }
  | { ok: false; reason: "rate_limited"; waitMinutes: number }
  | { ok: false; reason: "mail_failed" | "mail_unsure" };

export async function sendSiteAdminOtp(
  user: Pick<SiteAdminUser, "id" | "email">,
  headers: Headers,
  now = new Date(),
): Promise<SendOtpResult> {
  const userKey = await keyedHash(JSON.stringify(["site-admin-otp-send-user", user.id]));
  const ipKey = await keyedHash(JSON.stringify(["site-admin-otp-send-ip", networkOf(clientIp(headers))]));

  const ipSlot = await takeSendSlot(ipKey, SEND_LIMIT_IP, now);
  if (!ipSlot.ok) return { ok: false, reason: "rate_limited", waitMinutes: ipSlot.waitMinutes };
  const userSlot = await takeSendSlot(userKey, SEND_LIMIT_USER, now);
  if (!userSlot.ok) return { ok: false, reason: "rate_limited", waitMinutes: userSlot.waitMinutes };

  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const hash = sha256Hex(code);

  const mailOutcome = await sendEmail<"sent" | "not_sent" | "unsure">(
    {
      to: user.email,
      subject: "Allpage — 站长验证码 / Site Admin Code",
      // theme-lint:off — email HTML, not workspace UI
      html: mailHtml`<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;padding:24px">
        <p style="font-size:14px;color:#555">Allpage</p>
        <p style="font-size:28px;font-weight:600;letter-spacing:6px;margin:16px 0">${code}</p>
        <p style="font-size:13px;color:#777">10 minutes · 10 分钟内有效</p>
      </div>`,
      // theme-lint:on
      text: `Allpage: ${code} (10 min)`,
    },
    {
      sent: () => "sent",
      notSent: (why) => {
        logFailure("site-admin otp mail", new Error(why));
        return "not_sent";
      },
      unsure: (why) => {
        logFailure("site-admin otp mail", new Error(why));
        return "unsure";
      },
    },
  );

  if (mailOutcome !== "sent") {
    return { ok: false, reason: mailOutcome === "unsure" ? "mail_unsure" : "mail_failed" };
  }

  const identifier = otpIdentifier(user.id);
  const expires = new Date(now.getTime() + OTP_TTL_MS);
  await withTransaction(async (tx) => {
    await tx.delete(verificationTokens).where(eq(verificationTokens.identifier, identifier));
    await tx.insert(verificationTokens).values({ identifier, token: hash, expires });
  });
  return { ok: true };
}

export type VerifyOtpResult =
  | { ok: true; cookieValue: string }
  | { ok: false; reason: "expired" | "invalidated" }
  | { ok: false; reason: "wrong"; remaining: number };

export async function verifySiteAdminOtp(
  user: Pick<SiteAdminUser, "id" | "email" | "sessionVersion" | "loginId">,
  rawCode: string,
  now = new Date(),
): Promise<VerifyOtpResult> {
  const identifier = otpIdentifier(user.id);
  const submitted = rawCode.trim();
  const submittedHash = sha256Hex(submitted);
  const isSixDigits = /^\d{6}$/.test(submitted);

  return withTransaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(verificationTokens)
      .where(eq(verificationTokens.identifier, identifier))
      .for("update")
      .limit(1);

    if (!row) return { ok: false, reason: "expired" };
    if (row.expires.getTime() <= now.getTime()) {
      await tx.delete(verificationTokens).where(eq(verificationTokens.identifier, identifier));
      return { ok: false, reason: "expired" };
    }

    const failKey = await keyedHash(JSON.stringify(["site-admin-otp-fails", user.id, row.token]));
    const a = Buffer.from(submittedHash, "hex");
    const b = Buffer.from(row.token, "hex");
    const matched = isSixDigits && a.length === b.length && timingSafeEqual(a, b);

    if (matched) {
      const deleted = await tx
        .delete(verificationTokens)
        .where(and(eq(verificationTokens.identifier, identifier), eq(verificationTokens.token, row.token)))
        .returning({ identifier: verificationTokens.identifier });
      await tx.delete(rateLimits).where(eq(rateLimits.key, failKey));
      if (deleted.length !== 1) return { ok: false, reason: "expired" };
      return { ok: true, cookieValue: signSiteAdminCookie(user.id, user.sessionVersion, user.loginId, now) };
    }

    const [failRow] = await tx
      .insert(rateLimits)
      .values({ key: failKey, windowStart: now, count: 1 })
      .onConflictDoUpdate({
        target: rateLimits.key,
        set: { count: sql`${rateLimits.count} + 1` },
      })
      .returning();

    const count = failRow?.count ?? OTP_MAX_WRONG;
    if (count >= OTP_MAX_WRONG) {
      await tx.delete(verificationTokens).where(eq(verificationTokens.identifier, identifier));
      await tx.delete(rateLimits).where(eq(rateLimits.key, failKey));
      return { ok: false, reason: "invalidated" };
    }

    return { ok: false, reason: "wrong", remaining: OTP_MAX_WRONG - count };
  });
}
