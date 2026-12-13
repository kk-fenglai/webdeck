import { esc } from "@webdeck/deck";
import { lastMatchIndex } from "./patch";
import { mapStoredImages, strip, tagBody } from "./slots";

/**
 * The page document's security policy, sent as an HTTP response header by the route that serves it.
 * Markup cannot move or disable a header, so pageDocument does not rewrite the page for security.
 */
export function pageCsp(origin: string): string {
  return [
    "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox",
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    `img-src ${origin} data: blob:`,
    `media-src ${origin}`,
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; ");
}

export function pageHeaders(origin: string): Record<string, string> {
  return {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": pageCsp(origin),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "private, no-store",
    "X-Robots-Tag": "noindex",
  };
}

/** The badge text comes only from this set, so nothing a token or a page carries reaches the CSS. */
export const BADGE_LABELS = { zh: "AI 生成", en: "AI generated" } as const;
export type BadgeLang = keyof typeof BADGE_LABELS;
export const isBadgeLang = (v: unknown): v is BadgeLang => typeof v === "string" && Object.hasOwn(BADGE_LABELS, v);

// theme-lint:off — badge drawn over the user's page, not app chrome
const badgeCss = (lang: BadgeLang) => `span[data-wd-badge]::after{content:"${BADGE_LABELS[lang]}";position:absolute;right:6px;bottom:6px;padding:2px 6px;border-radius:4px;background:rgba(0,0,0,.6);color:#fff;font:12px/1.4 system-ui,sans-serif;pointer-events:none}`;
// theme-lint:on

// The frame may not navigate itself away (the wrapper frames only the app origin), so a link that leaves the document
// opens in a new tab instead; a same-document # link stays.
const LINK_OPENER = `document.addEventListener("click",function(e){var a=e.target&&e.target.closest&&e.target.closest("a[href]");if(!a)return;var h=a.getAttribute("href"),u;try{u=new URL(h,location.href)}catch(x){return}if(u.protocol==="javascript:"||(h.indexOf("#")>=0&&u.href.split("#")[0]===location.href.split("#")[0]))return;a.setAttribute("target","_blank");a.setAttribute("rel","noopener")},true)`;

const REPORTER = `<script>(function(){var t=0,m=0;function r(){t=0;var d=document.documentElement,b=document.body,h=Math.max(d.scrollHeight,b?b.scrollHeight:0)||1;m=Math.max(m,Math.round((window.scrollY+innerHeight)/h*100));parent.postMessage({type:"wd:scroll",p:Math.max(0,Math.min(100,m))},"*")}function q(e){var el=e&&e.target;if(el&&el.nodeType===1&&el.scrollHeight>el.clientHeight)m=Math.max(m,Math.round((el.scrollTop+el.clientHeight)/el.scrollHeight*100));if(!t)t=setTimeout(r,200)}addEventListener("load",r);document.addEventListener("scroll",q,{capture:true,passive:true});addEventListener("resize",q);${LINK_OPENER}})()</script>`;

function injectBodyEnd(html: string, inject: string): string {
  const i = lastMatchIndex(html, /<\/body/gi);
  return i < 0 ? html + inject : html.slice(0, i) + inject + html.slice(i);
}

/** A stored image the page may show: its signed URL, and whether the image model drew it. */
export type ServedImage = { url: string; ai: boolean };

/**
 * The served page: stored images get their src (none, and no badge, when `image` returns null), AI badges when enabled,
 * the scroll reporter and the link opener. Whether an image is AI comes from `image`, never from the page's markup.
 * Security lives in pageHeaders.
 */
export function pageDocument(source: string, image: (id: string) => ServedImage | null, opts: { badges: boolean; lang?: BadgeLang }): string {
  const html = mapStoredImages(source, ({ id, tag }) => {
    const found = image(id);
    const img = `${tagBody(strip(tag, "src"))}${found ? ` src="${esc(found.url)}"` : ""}>`;
    return opts.badges && found?.ai ? `<span data-wd-badge style="position:relative;display:inline-block">${img}</span>` : img;
  });
  return injectBodyEnd(html, (opts.badges ? `<style>${badgeCss(opts.lang ?? "zh")}</style>` : "") + REPORTER);
}

/**
 * Policy for the page that frames a page document (the reader at /p/<slug> and the studio preview): it runs only its own
 * inline scripts (the tracker and the scroll relay), talks only to its own origin, and frames only the app origin that
 * serves page documents.
 */
export function wrapperCsp(appOrigin: string): string {
  return [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    "connect-src 'self'",
    `frame-src ${appOrigin}`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

const WRAPPER_SCRIPT = `<script>(function(){var f=document.getElementById("wd-frame");addEventListener("message",function(e){if(e.source!==f.contentWindow)return;var d=e.data;if(!d||d.type!=="wd:scroll"||typeof d.p!=="number"||!isFinite(d.p)||d.p<0||d.p>100)return;window.dispatchEvent(new CustomEvent("webdeck:scroll",{detail:{p:d.p}}))})})()</script>`;

export function frameWrapper(o: {
  title: string;
  lang: string;
  /** Absolute URL of the page document route. */
  src: string;
  /** Raw markup inserted into <head>; pass only server-built markup such as the tracker, never page content. */
  head?: string;
}): string {
  return `<!doctype html><html lang="${esc(o.lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(o.title)}</title>${o.head ?? ""}</head><body style="margin:0;overflow:hidden"><iframe id="wd-frame" sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" src="${esc(o.src)}" style="position:fixed;inset:0;width:100%;height:100%;border:0"></iframe>${WRAPPER_SCRIPT}</body></html>`;
}
