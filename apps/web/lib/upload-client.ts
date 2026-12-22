import { UserError } from "@/lib/errors";

/** Browser side of a direct upload: asks where to send the file for use in `space`, sends it there, and returns its key. */
export async function sendFile(file: File, space: string): Promise<string> {
  const res = await fetch("/api/uploads", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: file.name, size: file.size, type: file.type, space }),
  });
  const ticket = await res.json().catch(() => ({}));
  if (res.status === 413) throw new UserError("文件超过 50MB");
  if (!res.ok) throw new UserError(typeof ticket.error === "string" ? ticket.error : "上传失败");
  const put = await fetch(ticket.url, { method: ticket.method, headers: ticket.headers, body: file });
  if (!put.ok) throw new UserError("上传失败");
  return ticket.key;
}

/** Why a file was not taken, in words; the browser's own error for a lost connection is not. */
export const uploadProblem = (e: unknown) => (e instanceof UserError && e.message ? e.message : "上传失败");

/** Sends the file, then attaches it where `url` says, as { key }. `space` is the one the project there belongs to. */
export async function attachFile(url: string, file: File, space: string) {
  const key = await sendFile(file, space);
  return fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key }) });
}
