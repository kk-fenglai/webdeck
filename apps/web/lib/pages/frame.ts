import { esc } from "@webdeck/deck";
import { appUrl } from "../urls";
import { mapStoredImages, strip } from "./slots";

const QUOTED_TAG = (name: string) => new RegExp(`<${name}\\b(?:[^>"']|"[^"]*"|'[^']*')*>`, "gi");
const HAS_SRC = /[\s/"']src\s*=/i;
const HAS_HTTP_EQUIV = /[\s/"']http-equiv\s*=/i;

const BADGE_CSS = `span[data-wd-badge]::after{content:"AI 生成";position:absolute;right:6px;bottom:6px;padding:2px 6px;border-radius:4px;background:rgba(0,0,0,.6);color:#fff;font:12px/1.4 system-ui,sans-serif;pointer-events:none}`;

const SCROLL_REPORTER = `<script>(function(){var t=0,m=0;function r(){t=0;var d=document.documentElement,b=document.body,h=Math.max(d.scrollHeight,b?b.scrollHeight:0)||1;m=Math.max(m,Math.round((window.scrollY+innerHeight)/h*100));parent.postMessage({type:"wd:scroll",p:Math.max(0,Math.min(100,m))},"*")}function q(e){var el=e&&e.target;if(el&&el.nodeType===1&&el.scrollHeight>0)m=Math.max(m,Math.round((el.scrollTop+el.clientHeight)/el.scrollHeight*100));if(!t)t=setTimeout(r,200)}addEventListener("load",r);document.addEventListener("scroll",q,{capture:true,passive:true});addEventListener("resize",q)})()</script>`;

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
  const at = /^(?:\s|<!--[\s\S]*?-->)*<!doctype[^>]*>/i.exec(html)?.[0].length ?? 0;
  return html.slice(0, at) + inject + html.slice(at);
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
  return injectBodyEnd(html, SCROLL_REPORTER);
}

const WRAPPER_SCRIPT = `<script>(function(){var f=document.getElementById("wd-frame");addEventListener("message",function(e){if(e.source!==f.contentWindow)return;var d=e.data;if(!d||d.type!=="wd:scroll"||typeof d.p!=="number"||!isFinite(d.p)||d.p<0||d.p>100)return;window.dispatchEvent(new CustomEvent("webdeck:scroll",{detail:{p:d.p}}))});addEventListener("load",function(){window.dispatchEvent(new CustomEvent("webdeck:slidechange",{detail:{index:0}}))})})()</script>`;

export function frameWrapper(o: { title: string; lang: string; srcdoc: string; head?: string }): string {
  return `<!doctype html><html lang="${esc(o.lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(o.title)}</title>${o.head ?? ""}</head><body style="margin:0;overflow:hidden"><iframe id="wd-frame" sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" srcdoc="${esc(o.srcdoc)}" style="position:fixed;inset:0;width:100%;height:100%;border:0"></iframe>${WRAPPER_SCRIPT}</body></html>`;
}
