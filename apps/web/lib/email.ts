import { Resend } from "resend";
import { filled } from "@/lib/env";

export type Mail = { to: string; subject: string; html: string; text?: string };

export const mailFrom = () => filled(process.env.EMAIL_FROM) ?? "WebDeck <onboarding@resend.dev>";

/** Sends via Resend when configured; otherwise prints the mail to the server console (development). */
export async function sendEmail(mail: Mail): Promise<{ ok: boolean; error?: string }> {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    console.log(`\n[webdeck mail → ${mail.to}] ${mail.subject}\n${mail.text ?? mail.html}\n`);
    return { ok: true };
  }
  try {
    const resend = new Resend(key);
    const { error } = await resend.emails.send({
      from: mailFrom(),
      to: mail.to, subject: mail.subject, html: mail.html, text: mail.text,
    });
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}
