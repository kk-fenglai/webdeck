// Browser side of a direct upload: ask where to send the file, send it there, and return its key.
export async function sendFile(file: File): Promise<string> {
  const res = await fetch("/api/uploads", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: file.name, size: file.size, type: file.type }),
  });
  const ticket = await res.json().catch(() => ({}));
  if (res.status === 413) throw new Error("文件超过 50MB");
  if (!res.ok) throw new Error(typeof ticket.error === "string" ? ticket.error : "上传失败");
  const put = await fetch(ticket.url, { method: ticket.method, headers: ticket.headers, body: file });
  if (!put.ok) throw new Error("上传失败");
  return ticket.key;
}

/** Sends the file, then attaches it where `url` says, as { key }. */
export async function attachFile(url: string, file: File) {
  const key = await sendFile(file);
  return fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key }) });
}
