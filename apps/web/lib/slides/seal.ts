// Slides are Markdown, and Markdown may hold any HTML. Where WebDeck has to reach into the page (editing in the studio) or
// opens it itself (PDF export), the page runs no script but WebDeck's own. Works on built HTML; imported by the browser.

/** What slides may load: pictures, media, styles and fonts, as people have always put in them. No connections, frames or forms. */
export const LOADS = [
  "default-src 'none'",
  "style-src 'unsafe-inline' https:",
  "font-src https: data:",
  "img-src https: http: data: blob:",
  "media-src https: http: data: blob:",
  "form-action 'none'",
  "base-uri 'none'",
];

declare const sealed: unique symbol;
/** Slides in which no script runs but WebDeck's: the only HTML a frame in the app takes as srcDoc. */
export type SealedHtml = string & { [sealed]: true };

export const HEAD = "<head>";
export const SLIDES = '<main class="wd-deck">';
const RUNTIME = "\n</main>\n<script>";

/** A new one for every document: what is in the page was written before it existed. */
export function newNonce(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The built slides with a policy as their first tag that runs scripts carrying `nonce` only. Those are the ones in front
 * of the slides, where the builder escapes all text, and the runtime right behind them: the last of its kind, whatever
 * the slides contain. HTML the builder did not make runs none.
 */
export function sealSlides(html: string, nonce: string): SealedHtml {
  const policy = (scripts: string) => `<meta http-equiv="Content-Security-Policy" content="${[...LOADS, `script-src ${scripts}`].join("; ")}">`;
  const head = html.indexOf(HEAD);
  const start = html.indexOf(SLIDES);
  const end = html.lastIndexOf(RUNTIME);
  if (head < 0 || start < head || end < start) return (policy("'none'") + html) as SealedHtml;
  const own = (part: string) => part.replace(/<script(?=[\s>])/g, `<script nonce="${nonce}"`);
  const at = head + HEAD.length;
  const behind = end + RUNTIME.length;
  return (html.slice(0, at) + policy(`'nonce-${nonce}'`) + own(html.slice(at, start)) + html.slice(start, end) + own(RUNTIME) + html.slice(behind)) as SealedHtml;
}
