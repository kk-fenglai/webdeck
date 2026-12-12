import { esc } from "@webdeck/deck";
import { appUrl } from "../urls";
import { mapStoredImages, strip } from "./slots";

const QUOTED_TAG = (name: string) => new RegExp(`<${name}\\b(?:[^>"']|"[^"]*"|'[^']*')*>`, "gi");
const HAS_SRC = /\ssrc\s*=/i;
const HAS_HTTP_EQUIV = /\shttp-equiv\s*=/i;

const BADGE_CSS = `span[data-wd-badge]::after{content:"AI 生成";position:absolute;right:6px;bottom:6px;padding:2px 6px;border-radius:4px;background:rgba(0,0,0,.6);color:#fff;font:12px/1.4 system-ui,sans-serif;pointer-events:none}`;

const HEIGHT_REPORTER = `<script>(function(){function r(){var h=Math.ceil(document.documentElement.getBoundingClientRect().height);parent.postMessage({type:"wd:height",h:h},"*")}addEventListener("load",r);addEventListener("resize",r);if(window.ResizeObserver){var o=new ResizeObserver(r);o.observe(document.documentElement);if(document.body)o.observe(document.body)}r()})()</script>`;

function csp(): string {
  const origin = appUrl("");
  const policy = [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    `img-src ${origin} data: blob:`,
    `media-src ${origin}`,
    "connect-src 'none'",
    "form-action 'none'",
  ].join("; ");
  return `<meta http-equiv="Content-Security-Policy" content="${esc(policy)}">`;
}

function injectHead(html: string, inject: string): string {
  const head = /<head(?:\s(?:[^>"']|"[^"]*"|'[^']*')*)?>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + inject + html.slice(head.index + head[0].length);
  const root = /<html(?:\s(?:[^>"']|"[^"]*"|'[^']*')*)?>/i.exec(html);
  if (root) return html.slice(0, root.index + root[0].length) + `<head>${inject}</head>` + html.slice(root.index + root[0].length);
  return `<head>${inject}</head>${html}`;
}

function injectBodyEnd(html: string, inject: string): string {
  const i = html.toLowerCase().lastIndexOf("</body");
  return i < 0 ? html + inject : html.slice(0, i) + inject + html.slice(i);
}

export function pageDocument(source: string, imageUrl: (id: string) => string, opts: { badges: boolean }): string {
  let html = source
    .replace(/<script\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/script\s*>/gi, (m) => (HAS_SRC.test(m.slice(0, m.indexOf(">") + 1)) ? "" : m))
    .replace(QUOTED_TAG("meta"), (m) => (HAS_HTTP_EQUIV.test(m) ? "" : m));
  html = mapStoredImages(html, ({ id, ai, tag }) => {
    const body = strip(tag, "src").replace(/\s*\/?>$/, "");
    const img = `${body} src="${esc(imageUrl(id))}">`;
    return opts.badges && ai ? `<span data-wd-badge style="position:relative;display:inline-block">${img}</span>` : img;
  });
  html = injectHead(html, csp() + (opts.badges ? `<style>${BADGE_CSS}</style>` : ""));
  return injectBodyEnd(html, HEIGHT_REPORTER);
}

const WRAPPER_SCRIPT = `<script>(function(){var f=document.getElementById("wd-frame");addEventListener("message",function(e){if(e.source!==f.contentWindow)return;var d=e.data;if(!d||d.type!=="wd:height"||typeof d.h!=="number"||!isFinite(d.h)||d.h<0)return;f.style.height=Math.min(Math.ceil(d.h),1000000)+"px"});addEventListener("load",function(){window.dispatchEvent(new CustomEvent("webdeck:slidechange",{detail:{index:0}}))})})()</script>`;

export function frameWrapper(o: { title: string; lang: string; srcdoc: string; head?: string }): string {
  return `<!doctype html><html lang="${esc(o.lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(o.title)}</title>${o.head ?? ""}</head><body style="margin:0"><iframe id="wd-frame" sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" srcdoc="${esc(o.srcdoc)}" style="width:100%;height:100vh;border:0;display:block"></iframe>${WRAPPER_SCRIPT}</body></html>`;
}
