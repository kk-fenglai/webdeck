import { esc, tagEnd, TODO_MARK } from "@webdeck/deck";
import { MOST_PAGES, PAPER_RUNTIME, UNFINISHED, unfinishedPaper } from "./paper";
import { lastMatchIndex } from "./patch";
import { PHONE_SCRIPT, phonePaper } from "./phone";
import { mapStoredImages, strip, tagBody } from "./slots";
import { SURVEY_RUNTIME } from "./survey";

/** The sandbox of everything people make: scripts and links work, in an origin of its own. Never allow-same-origin. */
export const SANDBOX = "allow-scripts allow-popups allow-popups-to-escape-sandbox";

/**
 * The page document's security policy, sent as an HTTP response header by the route that serves it.
 * Markup cannot move or disable a header, so pageDocument does not rewrite the page for security.
 */
export function pageCsp(origin: string): string {
  return [
    `sandbox ${SANDBOX}`,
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

/**
 * Prints the document as it looks. Browsers leave backgrounds out unless the reader ticks a box, and in Chrome that box does not reach
 * a sandboxed frame. It has to be in the framed document: the page around does not pass it on. In a layer, so what the page itself says wins.
 */
export const PRINT_AS_SHOWN = "<style>@layer{html{-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style>";

/** The badge text comes only from this set, so nothing a token or a page carries reaches the CSS. */
export const BADGE_LABELS = { zh: "AI 生成", en: "AI generated" } as const;
export type BadgeLang = keyof typeof BADGE_LABELS;
export const isBadgeLang = (v: unknown): v is BadgeLang => typeof v === "string" && Object.hasOwn(BADGE_LABELS, v);

// theme-lint:off — badge drawn over the user's page, not app chrome
const badgeCss = (lang: BadgeLang) => `span[data-wd-badge]::after{content:"${BADGE_LABELS[lang]}";position:absolute;right:6px;bottom:6px;padding:2px 6px;border-radius:4px;background:rgba(0,0,0,.6);color:#fff;font:12px/1.4 system-ui,sans-serif;pointer-events:none}`;
const TODO_CSS = "<style>.wd-todo{background:#fff3bf;color:#000;border-bottom:2px solid #f0b400;padding:0 4px;border-radius:2px}</style>";
// theme-lint:on

const EMPTY_BRACES = /\{\{\s*\}\}/g;
const RAW_SKIP_TAG = /^(script|style|textarea|title|xmp|iframe|noembed|noframes|noscript|plaintext)$/i;
const NESTED_SKIP_TAG = /^(pre|code|svg|math|option)$/i;
const OPTION_END_OPEN = /^(option|optgroup|hr)$/i;
const OPTION_END_CLOSE = /^(select|datalist|optgroup)$/i;

/**
 * Renders [[待补充：…]] as yellow badges (matching slides) and strips stray empty `{{}}` in visible text.
 * Uses `tagEnd` so `>` inside quoted attribute values never ends a tag, skips comments, raw-text/plaintext elements,
 * foreign content (<svg>, <math>), <option>, and code elements, and preserves existing HTML character references inside
 * [[待补充：…]] without double-escaping. Linear in input length.
 */
function polishPageText(html: string): { html: string; hasTodo: boolean } {
  if (!html.includes("[[") && !html.includes("{{")) return { html, hasTodo: false };
  let hasTodo = false;
  const transformText = (text: string) =>
    text
      .replace(TODO_MARK, (_m: string, k: string, t: string) => {
        hasTodo = true;
        const clean = t.replace(EMPTY_BRACES, "").trim();
        const prefix = k === "待补充" ? (clean ? "待补充：" : "待补充") : (clean ? `${k}: ` : k);
        return `<span class="wd-todo">${prefix}${clean}</span>`;
      })
      .replace(EMPTY_BRACES, "");

  let out = "";
  let textStart = 0;
  let i = 0;
  const skipStack: string[] = [];
  const n = html.length;

  const flushText = (end: number) => {
    if (end <= textStart) return;
    const chunk = html.slice(textStart, end);
    out += skipStack.length > 0 ? chunk : transformText(chunk);
  };

  while (i < n) {
    const lt = html.indexOf("<", i);
    if (lt < 0) {
      flushText(n);
      break;
    }

    if (html.startsWith("<!--", lt)) {
      flushText(lt);
      const after = lt + 4;
      const close = /^-?>/.test(html.slice(after, after + 2)) ? /-?>/g : /--!?>/g;
      close.lastIndex = after;
      const m = close.exec(html);
      const end = m ? close.lastIndex : n;
      out += html.slice(lt, end);
      i = textStart = end;
      continue;
    }

    if (html[lt + 1] === "/") {
      const nameMatch = /^<\/([a-zA-Z][^\s/>]*)/.exec(html.slice(lt, lt + 32));
      if (!nameMatch) {
        i = lt + 1;
        continue;
      }
      flushText(lt);
      const gt = html.indexOf(">", lt + nameMatch[0].length);
      const end = gt < 0 ? n : gt + 1;
      out += html.slice(lt, end);
      const lower = nameMatch[1].toLowerCase();
      if (skipStack.at(-1) === "option" && OPTION_END_CLOSE.test(lower)) {
        skipStack.pop();
      } else if (NESTED_SKIP_TAG.test(lower)) {
        const idx = skipStack.lastIndexOf(lower);
        if (idx >= 0) skipStack.length = idx;
      }
      i = textStart = end;
      continue;
    }

    if (html[lt + 1] === "!" || html[lt + 1] === "?") {
      flushText(lt);
      const gt = html.indexOf(">", lt + 2);
      const end = gt < 0 ? n : gt + 1;
      out += html.slice(lt, end);
      i = textStart = end;
      continue;
    }

    const openMatch = /^<([a-zA-Z][^\s/>]*)/.exec(html.slice(lt, lt + 32));
    if (!openMatch) {
      i = lt + 1;
      continue;
    }

    const end = tagEnd(html, lt + openMatch[0].length);
    if (end < 0) {
      flushText(lt);
      out += html.slice(lt);
      break;
    }

    flushText(lt);
    const tag = html.slice(lt, end);
    out += tag;
    const tagName = openMatch[1];
    const lower = tagName.toLowerCase();
    const selfClosing = tag.endsWith("/>");

    if (skipStack.at(-1) === "option" && OPTION_END_OPEN.test(lower)) {
      skipStack.pop();
    }

    if (!selfClosing && RAW_SKIP_TAG.test(lower)) {
      if (lower === "plaintext") {
        out += html.slice(end);
        break;
      }
      const close = new RegExp(`</${tagName}(?=[\\s/>])`, "gi");
      close.lastIndex = end;
      const cm = close.exec(html);
      if (!cm) {
        out += html.slice(end);
        break;
      }
      const closeGt = html.indexOf(">", cm.index + cm[0].length);
      const next = closeGt < 0 ? n : closeGt + 1;
      out += html.slice(end, next);
      i = textStart = next;
      continue;
    }

    if (!selfClosing && NESTED_SKIP_TAG.test(lower)) skipStack.push(lower);
    i = textStart = end;
  }

  return { html: out, hasTodo };
}

// The frame may not navigate itself away (the wrapper frames only the app origin), so a link that leaves the document
// opens in a new tab instead; a same-document # link stays.
const LINK_OPENER = `document.addEventListener("click",function(e){var a=e.target&&e.target.closest&&e.target.closest("a[href]");if(!a)return;var h=a.getAttribute("href"),u;try{u=new URL(h,location.href)}catch(x){return}if(u.protocol==="javascript:"||(h.indexOf("#")>=0&&u.href.split("#")[0]===location.href.split("#")[0]))return;a.setAttribute("target","_blank");a.setAttribute("rel","noopener")},true)`;

const REPORTER = `<script>(function(){parent.postMessage({type:"wd:ready"},"*");addEventListener("message",function(e){if(e.source===parent&&e.data&&e.data.type==="wd:ping")parent.postMessage({type:"wd:pong",id:e.data.id},"*")});var t=0,m=0;function r(){t=0;var d=document.documentElement,b=document.body,h=Math.max(d.scrollHeight,b?b.scrollHeight:0)||1;m=Math.max(m,Math.round((window.scrollY+innerHeight)/h*100));parent.postMessage({type:"wd:scroll",p:Math.max(0,Math.min(100,m))},"*")}function q(e){var el=e&&e.target;if(el&&el.nodeType===1&&el.scrollHeight>el.clientHeight)m=Math.max(m,Math.round((el.scrollTop+el.clientHeight)/el.scrollHeight*100));if(!t)t=setTimeout(r,200)}addEventListener("load",r);document.addEventListener("scroll",q,{capture:true,passive:true});addEventListener("resize",q);${LINK_OPENER}})()</script>`;

/** Puts markup at the end of the document's body. `inject` is inserted as it is: nothing in it is read as a replacement pattern. */
export function injectBodyEnd(html: string, inject: string): string {
  const i = lastMatchIndex(html, /<\/body/gi);
  return i < 0 ? html + inject : html.slice(0, i) + inject + html.slice(i);
}

/** A stored image the page may show: its signed URL, and whether the image model drew it. */
export type ServedImage = { url: string; ai: boolean };

/**
 * The served page: stored images get their src (none, and no badge, when `image` returns null), AI badges when enabled,
 * the line that prints it as shown, the scroll reporter and the link opener, the copy for paper, and the questions' name field and submit button when the page asks any. Whether an image is AI comes from `image`, never from the page's markup.
 * Security lives in pageHeaders.
 */
export function pageDocument(source: string, image: (id: string) => ServedImage | null, opts: { badges: boolean; lang?: BadgeLang }): string {
  const mapped = mapStoredImages(source, ({ id, tag }) => {
    const found = image(id);
    const img = `${tagBody(strip(tag, "src"))}${found ? ` src="${esc(found.url)}"` : ""}>`;
    return opts.badges && found?.ai ? `<span data-wd-badge style="position:relative;display:inline-block">${img}</span>` : img;
  });
  const { html, hasTodo } = polishPageText(mapped);
  const survey = /data-wd-question/i.test(html) ? `<script>${SURVEY_RUNTIME}</script>` : "";
  return injectBodyEnd(html, (opts.badges ? `<style>${badgeCss(opts.lang ?? "zh")}</style>` : "") + (hasTodo ? TODO_CSS : "") + PRINT_AS_SHOWN + REPORTER + `<script>${PAPER_RUNTIME}</script>` + survey);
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

/** The most characters a page may keep in the reader's browser: every page shares the few megabytes that Allpage has there. */
const MOST_KEPT = 20_000;

const inScript = (value: string | undefined) => JSON.stringify(value ?? null).replace(/</g, "\\u003c");

/** Whether the page keeps something in the reader's browser, by the messages its script sends. */
export const keepsInBrowser = (html: string) => html.includes("wd:store:");

/**
 * Relays the frame's messages: scroll depth to the tracker, how many sheets of paper the page takes and of what size (numbers only, within limits), and answers to `answersUrl` (on this page's own origin, so
 * the link's gate cookies go with them). Without `answersUrl` (the studio preview) answers are refused as "preview".
 *
 * It also keeps one text per project in the reader's browser, which the sandboxed page cannot do itself: "wd:store:get" reads it,
 * "wd:store:set" replaces it ("" removes it). This storage is Allpage's own, so the key comes from here and never from the page.
 */
const wrapperScript = (answersUrl: string | undefined, storeKey: string | undefined, ttlMs: number | undefined) => {
  const refreshAfter = ttlMs && ttlMs > 0 ? Math.max(1, ttlMs - Math.min(60_000, Math.floor(ttlMs / 10))) : 0;
  return `<script>(function(){var P,f=document.getElementById("wd-frame"),A=${inScript(answersUrl)},K=${inScript(storeKey && `wd:page:${storeKey}`)},E=${refreshAfter}?Date.now()+${refreshAfter}:0,R=false,U=false,L=false,D=false,T=0,G=0,W=0,I=0;function rk(){return"wd:reload:"+location.pathname+location.search}function pr(s){if(typeof s!=="string"||!s)return{n:0,t:0};var p=s.split(","),n=Number(p[0]),t=Number(p[1]);return p.length===2&&isFinite(n)&&n>=0&&isFinite(t)&&t>=0?{n:n,t:t}:{n:0,t:0}}function lr(){var k=rk(),s=null;try{s=sessionStorage.getItem(k)}catch(x){}if(s)return pr(s);try{var pre="wd:r:"+k+"|",wn=typeof window!=="undefined"?window.name:"";if(typeof wn==="string"&&wn.indexOf(pre)===0)return pr(wn.slice(pre.length))}catch(x){}return{n:0,t:0}}function sr(n,t){var k=rk(),v=n+","+t;try{sessionStorage.setItem(k,v);if(sessionStorage.getItem(k)===v)return true}catch(x){}try{var tag="wd:r:"+k+"|"+v;window.name=tag;if(window.name===tag)return true}catch(x){}return false}function reset(){var r=lr();if(r.n>0)sr(0,r.t)}function recover(){var now=Date.now(),r=lr(),n=r.n;if(n>=3){if(r.t&&now-r.t>=600000)n=0;else{D=true;return}}var el=now-r.t;if(r.t&&el>=0&&el<15000){if(!W)W=setTimeout(function(){W=0;if(document.hidden){D=true;return}recover()},15000-el);return}if(W){clearTimeout(W);W=0}if(!sr(n+1,now))return;location.reload()}function probe(){if(!L||document.hidden||G)return;var id=++I;G=setTimeout(function(){G=0;if(!document.hidden)recover()},1500);try{f.contentWindow.postMessage({type:"wd:ping",id:id},"*")}catch(x){clearTimeout(G);G=0;recover()}}function checkReturn(force){if(document.hidden)return;if(D){var r=lr();if(r.n>=3&&(!r.t||Date.now()-r.t<600000))return;D=false;probe();return}if(force||(E&&Date.now()>=E))probe()}function store(d,set){var r={type:"wd:store:done",id:typeof d.id==="number"&&isFinite(d.id)?d.id:0,ok:false},v=d.value;if(!K)r.error="preview";else if(set&&(typeof v!=="string"||v.length>${MOST_KEPT}))r.error="invalid";else try{if(set){if(v)localStorage.setItem(K,v);else localStorage.removeItem(K)}r.value=localStorage.getItem(K)||"";r.ok=true}catch(x){r.error="unavailable"}f.contentWindow.postMessage(r,"*")}function done(id,ok,error){f.contentWindow.postMessage({type:"wd:answers:done",id:id,ok:ok,error:error},"*")}function whole(n,min,max){return typeof n==="number"&&n%1===0&&n>=min&&n<=max}function paper(n,s,w){if(!whole(n,1,${MOST_PAGES})||!Array.isArray(s)||s.length!==2||!whole(s[0],200,4000)||!whole(s[1],200,6000))return;if(!P){P=document.createElement("style");document.head.appendChild(P)}P.textContent="@page{size:"+s[0]+"px "+s[1]+"px;margin:0}@media print{body{display:block!important;position:static!important;overflow:visible!important}"+(w===true?"#wd-unfinished{display:none}":"#wd-unfinished{position:absolute;top:0;left:0}#wd-frame{box-sizing:border-box;padding-top:${UNFINISHED}px!important}")+"#wd-frame{display:block!important;position:static!important;margin:0;transform:none;width:"+s[0]+"px!important;height:"+n*s[1]+"px!important}}"}function answer(d){var id=typeof d.id==="number"&&isFinite(d.id)?d.id:0,a=d.answers,body;if(typeof d.name!=="string"||d.name.length>200||!a||typeof a!=="object"||Array.isArray(a)||Object.keys(a).length>100)return done(id,false,"invalid");if(!A)return done(id,false,"preview");try{body=JSON.stringify({name:d.name,answers:a})}catch(x){return done(id,false,"invalid")}if(body.length>16000)return done(id,false,"invalid");fetch(A,{method:"POST",headers:{"content-type":"application/json"},body:body,credentials:"same-origin"}).then(function(r){if(r.ok)return done(id,true);if(r.status===429)return r.json().then(function(j){done(id,false,j&&j.error==="full"?"full":"rate")},function(){done(id,false,"rate")});done(id,false,r.status===400?"invalid":r.status===401||r.status===403||r.status===404||r.status===410?"closed":"network")},function(){done(id,false,"network")})}if(f&&f.addEventListener)f.addEventListener("load",function(){L=true;if(R){R=false;U=false;return}U=true;if(T)clearTimeout(T);T=setTimeout(function(){T=0;if(U){if(document.hidden)D=true;else recover()}},500)});if(document.addEventListener)document.addEventListener("visibilitychange",function(){if(!document.hidden)checkReturn(false)});addEventListener("focus",function(){checkReturn(false)});addEventListener("pageshow",function(e){if(e&&e.persisted)checkReturn(true)});addEventListener("message",function(e){if(e.source!==f.contentWindow)return;var d=e.data;if(!d)return;if(d.type==="wd:ready"){L=true;D=false;if(U)U=false;else R=true;if(T){clearTimeout(T);T=0}if(G){clearTimeout(G);G=0}if(W){clearTimeout(W);W=0}reset();return}if(d.type==="wd:pong"){if(G&&d.id===I){clearTimeout(G);G=0;if(W){clearTimeout(W);W=0}reset()}return}if(d.type==="wd:answers")return answer(d);if(d.type==="wd:store:get")return store(d);if(d.type==="wd:store:set")return store(d,true);if(d.type==="wd:pages")return paper(d.pages,d.sheet,d.whole);if(d.type!=="wd:scroll"||typeof d.p!=="number"||!isFinite(d.p)||d.p<0||d.p>100)return;window.dispatchEvent(new CustomEvent("webdeck:scroll",{detail:{p:d.p}}))})})()</script>`;
};

export function frameWrapper(o: {
  title: string;
  lang: string;
  /** Absolute URL of the page document route. */
  src: string;
  /** How long `src` stays valid (ms). When set, the wrapper reloads itself once the page returns after expiry. */
  ttlMs?: number;
  /** Raw markup inserted into <head>; pass only server-built markup such as the tracker, never page content. */
  head?: string;
  /** Where the reader's answers to the page's questions are posted; none in the studio preview. */
  answersUrl?: string;
  /** Names the project in the reader's browser, the same after every publish; none in the studio preview, which keeps nothing. */
  storeKey?: string;
  /** Raw markup of the strip under the frame, server-built like `head`; the frame then takes the height that is left. */
  note?: string;
}): string {
  const [body, frame] = o.note
    ? ["position:fixed;inset:0;display:flex;flex-direction:column", "flex:1;min-height:0;width:100%"]
    : ["", "position:fixed;inset:0;width:100%;height:100%"];
  const unfinished = unfinishedPaper(o.lang);
  return `<!doctype html><html lang="${esc(o.lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(o.title)}</title>${unfinished.head}${o.head ?? ""}</head><body style="margin:0;overflow:hidden${body && `;${body}`}">${unfinished.body}<iframe id="wd-frame" sandbox="${SANDBOX}" src="${esc(o.src)}" style="${frame};border:0"></iframe>${o.note ?? ""}${phonePaper(o.lang)}<script>${PHONE_SCRIPT}</script>${wrapperScript(o.answersUrl, o.storeKey, o.ttlMs)}</body></html>`;
}
