import { UserError } from "@/lib/errors";
import { msg, readMessage, type Message } from "@/lib/i18n/errors";
import { noAnswer } from "@/lib/no-answer";

/** Browser side of a direct upload: asks where to send the file for use in `space`, sends it there, and returns its key. */
export async function sendFile(file: File, space: string): Promise<string> {
  const res = await fetch("/api/uploads", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: file.name, size: file.size, type: file.type, space }),
  });
  const ticket = await res.json().catch(() => ({}));
  if (!res.ok) throw new UserError(readMessage(ticket.error));
  const put = await fetch(ticket.url, { method: ticket.method, headers: ticket.headers, body: file });
  if (!put.ok) throw new UserError(msg("upload.failed"));
  return ticket.key;
}

/** Why a file was not taken; the browser's own error for a lost connection is no reason for a person. */
export const uploadProblem = (e: unknown): Message => (e instanceof UserError ? e.said : msg("upload.failed"));

/** Hands a file that was sent to where `url` says. */
export const attachKey = (url: string, key: string) =>
  fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key }) });

/** Sends the file, then attaches it where `url` says, as { key }. `space` is the one the project there belongs to. */
export async function attachFile(url: string, file: File, space: string) {
  const key = await sendFile(file, space);
  return attachKey(url, key).catch((e) => { throw new UserError(noAnswer(e, "step.unknown")); });
}
