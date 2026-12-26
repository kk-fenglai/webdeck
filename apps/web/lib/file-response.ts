// The one way a stored file leaves Allpage. The uploader chose the name and the type recorded with it, so neither says
// what the file is: only what its bytes show to be a PDF or a photo opens in the browser, and the rest is saved.
type Shown = "application/pdf" | "image/png" | "image/jpeg" | "image/gif" | "image/webp" | "image/avif";

const latin = (data: Uint8Array, from: number, to: number) => String.fromCharCode(...data.subarray(from, to));

/** The type of a file a browser may show, by its first bytes; null for everything else, an SVG included. */
export function shownType(data: Uint8Array): Shown | null {
  const start = latin(data, 0, 12);
  if (start.startsWith("%PDF-")) return "application/pdf";
  if (start.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (start.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (/^GIF8[79]a/.test(start)) return "image/gif";
  if (/^RIFF[\s\S]{4}WEBP/.test(start)) return "image/webp";
  if (/^[\s\S]{4}ftypavi[fs]/.test(start)) return "image/avif";
  return null;
}

/** An uploaded file, shown or saved. */
export function fileResponse(data: Uint8Array, name: string): Response {
  const type = shownType(data);
  return new Response(new Uint8Array(data), {
    headers: {
      "content-type": type ?? "application/octet-stream",
      "content-disposition": `${type ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(name)}`,
      "cache-control": "private, max-age=3600",
      "x-content-type-options": "nosniff",
      // A PDF goes without: its viewer keeps the file's scripts out of this origin, and Safari's viewer is untested under a sandbox
      ...(type === "application/pdf" ? {} : { "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox" }),
    },
  });
}
