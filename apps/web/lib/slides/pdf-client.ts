// The studio's "Export PDF": asks for the file and saves it, or says why there is none.
import { msg, readMessage, type Message } from "@/lib/i18n/errors";

/** Why the answer is not a PDF, or null when it is one. A function that crashed or was stopped answers with no words of ours. */
export async function pdfRefusal(res: Response): Promise<Message | null> {
  // signed out: the request was sent on to the login page
  if (res.redirected) return msg("unauthorized");
  if (res.ok && res.headers.get("content-type") === "application/pdf") return null;
  if (res.status === 504) return msg("pdf.slow");
  const said = readMessage(((await res.json().catch(() => null)) as { error?: unknown } | null)?.error);
  return said.code === "unknown" ? msg("pdf.failed") : said;
}

/** Saves the slides as a PDF. Returns why it could not. */
export async function savePdf(url: string): Promise<Message | null> {
  try {
    const res = await fetch(url);
    const refused = await pdfRefusal(res);
    if (refused) return refused;
    const name = /filename\*=UTF-8''([^;]+)/.exec(res.headers.get("content-disposition") ?? "")?.[1];
    const href = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement("a"), { href, download: name ? decodeURIComponent(name) : "slides.pdf" });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 60_000);
    return null;
  } catch {
    return msg("pdf.connection");
  }
}
