import { Resend } from "resend";
import { filled } from "@/lib/env";
import { codeOf, noConnection, printMail } from "@/lib/errors";

export type Mail = { to: string; subject: string; html: string; text?: string };

export const mailFrom = () => filled(process.env.EMAIL_FROM) ?? "WebDeck <onboarding@resend.dev>";

/**
 * Sends via Resend when configured; otherwise prints the mail to the server console (development), except on Vercel,
 * where the mail counts as not sent. `error` is Resend's status and error code: its message can name other addresses of the account.
 */
export async function sendEmail(mail: Mail): Promise<{ ok: boolean; error?: string }> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return printMail({ to: mail.to, subject: mail.subject, body: mail.text ?? mail.html }) ? { ok: true } : { ok: false, error: "not configured" };
  try {
    const resend = new Resend(key);
    const { error } = await resend.emails.send({
      from: mailFrom(),
      to: mail.to, subject: mail.subject, html: mail.html, text: mail.text,
    });
    if (error) return { ok: false, error: [error.statusCode && `HTTP ${error.statusCode}`, codeOf(error.name)].filter(Boolean).join(" ") || "error" };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: noConnection(e) };
  }
}
