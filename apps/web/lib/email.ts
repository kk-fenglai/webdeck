import { Resend } from "resend";
import { filled } from "@/lib/env";
import { oneLine, type MailHtml } from "@/lib/markup";
import { codeOf, whyNoAnswer, printMail } from "@/lib/errors";

export type Mail = { to: string; subject: string; html: MailHtml; text?: string };

/**
 * What to do with each way a mail, or an alert to a robot, can end; a caller has to say all three. `why` is a status and error
 * code of the service's, or a state: its message can name other addresses of the account.
 */
export type SendEnds<T> = {
  sent: () => T;
  /** Refused, or never handed over (no key to send with, no connection): certainly nothing arrived. */
  notSent: (why: string) => T;
  /** No answer, or one that does not settle it: it may arrive. Sending it again is for a person to decide. */
  unsure: (why: string) => T;
};

export const mailFrom = () => filled(process.env.EMAIL_FROM) ?? "Allpage <onboarding@resend.dev>";

/** A person waits for this. Every caller runs far longer: Vercel stops a function after 300 s unless it asks for less, and none that sends mail does. */
const ANSWER_WITHIN_MS = 10_000;

/** Whether mail can be sent from here. Without it, a development server prints the mail instead. */
export const canMail = () => !!process.env.RESEND_API_KEY;

/** Sends via Resend when configured; otherwise prints the mail to the server console (development), except on Vercel, where it is not sent. */
export async function sendEmail<T>({ subject, ...rest }: Mail, ends: SendEnds<T>): Promise<T> {
  const mail: Mail = { ...rest, subject: oneLine(subject) };
  const key = process.env.RESEND_API_KEY;
  if (!key) return printMail({ to: mail.to, subject: mail.subject, body: mail.text ?? mail.html.source }) ? ends.sent() : ends.notSent("not configured");
  const [end, why] = await askResend(key, mail);
  return ends[end](why);
}

async function askResend(key: string, mail: Mail): Promise<[end: keyof SendEnds<unknown>, why: string]> {
  const signal = AbortSignal.timeout(ANSWER_WITHIN_MS);
  try {
    const { data, error } = await new Resend(key).emails.send({ from: mailFrom(), to: mail.to, subject: mail.subject, html: mail.html.source, text: mail.text }, { signal });
    if (data) return ["sent", ""];
    // The library reports a time-out and a broken connection alike, as an error without a status.
    const status = error?.statusCode;
    if (!status) return ["unsure", signal.aborted ? "timed out" : "no answer"];
    // Only a 4xx says the mail was not taken; Resend does not say so of a 5xx, which can also come from a gateway in front of it.
    return [status >= 400 && status < 500 ? "notSent" : "unsure", [`HTTP ${status}`, codeOf(error.name)].filter(Boolean).join(" ")];
  } catch (e) {
    return ["unsure", whyNoAnswer(e)];
  }
}
