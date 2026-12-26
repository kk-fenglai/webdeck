// Slides are Markdown, and Markdown may hold any HTML: scripts, forms, event attributes. This file is how such a page is
// shown without giving it the account of the person looking. It works on the built HTML, so versions stored long ago are
// covered when they are served. A reader gets the page inside a sandboxed frame (slidesReader); the presenting, preview
// and cover routes send it with a sandbox header (slidesCsp). The studio and the PDF export use seal.ts.
import { esc } from "@webdeck/deck";
import { injectBodyEnd, PRINT_AS_SHOWN, SANDBOX } from "@/lib/pages/frame";
import { HEAD, LOADS, SLIDES } from "./seal";

/** For slides that are the whole answer. The sandbox is in the header, so it holds however the address is opened. */
export const slidesCsp = [`sandbox ${SANDBOX}`, ...LOADS, "script-src 'unsafe-inline'"].join("; ");

/** For slidesReader. The framed document inherits it, hence what slides load; connections are for the tracker, and the document gives them up in its first tag. */
export const slidesReaderCsp = [...LOADS, "script-src 'unsafe-inline'", "connect-src 'self'"].join("; ");

/** Links that start a mail, a call or a chat. The page around the slides follows them: in the frame its policy stops them, and in a new tab they leave an empty one. */
const APPS = "/^(mailto|tel|sms|whatsapp|weixin|tg|viber|skype|line):/i";

/**
 * First in the framed document. It has no address of its own: the slide to start on comes in the frame's name, and the
 * runtime's writing of #/3 into the address, which would throw here, is done by the page around it. Clicks are handled
 * from here on, because links can be on screen before the end of the document has been read.
 */
const FRAMED_HEAD = `<meta http-equiv="Content-Security-Policy" content="connect-src 'none'"><script>(function(){history.replaceState=function(){};try{var n=JSON.parse(window.name).slide;if(n)location.hash="#/"+n}catch(e){}
function post(m){parent.postMessage(m,"*")}
document.addEventListener("click",function(e){
var a=e.target&&e.target.closest&&e.target.closest("[data-track],a[href]");if(!a)return;
var h=a.getAttribute("href")||"",plain=!(e.metaKey||e.ctrlKey||e.shiftKey);
post({type:"wd:click",track:(a.getAttribute("data-track")||"").slice(0,40),url:String(a.href||"").slice(0,2000),href:h.slice(0,200),download:a.hasAttribute("download")});
if(h.charAt(0)==="#"){e.preventDefault();var n=/^#\\/(\\d+)/.exec(h),to=null;if(n){if(window.webdeck)window.webdeck.go(+n[1]);else location.hash=h}else{try{to=document.getElementById(decodeURIComponent(h.slice(1)))}catch(x){}if(to)to.scrollIntoView()}}
else if(plain&&a.closest("#wd-lang")){e.preventDefault();post({type:"wd:lang",lang:a.getAttribute("data-lang")})}
else if(${APPS}.test(a.href)){e.preventDefault();post({type:"wd:app",url:a.href})}
else if(h&&!/^javascript:/i.test(a.href)){a.setAttribute("target","_blank");a.setAttribute("rel","noopener")}
},true)})()</script>${PRINT_AS_SHOWN}`;

/** Last in the framed document, after the runtime: tells the page around it what a reader does, and takes the slide to go to. */
const FRAMED_END = `<script>(function(){
var last="",most=0;
// The first one says whether keys arrive here. Chrome runs this document in a process of its own, and the focus given before it was there is lost.
function post(m){parent.postMessage(m,"*")}
function state(){var w=window.webdeck;if(!w)return;var m={type:"wd:state",slide:w.index,total:w.total,mode:w.mode},k=JSON.stringify(m);if(k!==last){if(!last)m.focus=document.hasFocus();last=k;post(m)}}
try{var mode=JSON.parse(window.name).mode;if(mode&&window.webdeck)window.webdeck.setMode(mode)}catch(e){}
state();
addEventListener("webdeck:slidechange",state);
// A slide that does not fit takes more than one page of paper, and once printing begins it is too late to tell the page around how many.
// So they are made when the reader reaches for it: the pointer leaves the page for the browser's menu, Ctrl or Cmd goes down, the window loses the focus. Never as the page opens.
var made=false;
function pages(){var w=window.webdeck;if(w&&w.paper){made=true;post({type:"wd:pages",pages:w.paper()})}}
function first(){if(!made)pages()}
document.documentElement.addEventListener("mouseleave",first);
addEventListener("blur",first);
addEventListener("keydown",function(e){if(e.key==="Control"||e.key==="Meta"||e.ctrlKey||e.metaKey)first()},true);
if(document.fonts)document.fonts.addEventListener("loadingdone",function(){if(made)pages()});
document.addEventListener("load",function(e){var t=e.target;if(made&&t.closest&&t.closest(".slide:not(.wd-page)"))pages()},true);
new MutationObserver(state).observe(document.body,{attributes:true,attributeFilter:["class"]});
addEventListener("scroll",function(){var h=document.documentElement,p=Math.min(100,Math.round((h.scrollTop+innerHeight)/h.scrollHeight*100));if(p>most){most=p;post({type:"wd:scroll",p:p})}},{passive:true});
addEventListener("message",function(e){var d=e.data;if(e.source===parent&&d&&d.type==="wd:go"&&window.webdeck)window.webdeck.go(d.slide)});
})()</script>`;

/** Of paper, whatever the slides ask for: a script in them must not make a reader print without end. */
const MOST_PAGES = 2000;

/**
 * Runs in the page around the slides. What comes from the frame may come from a script in the slides, so each message
 * is one of six shapes, with every field checked, and none can name a web address, a cookie or the reader's email. The
 * times are taken here. A message of a new kind (copying) gets its own checked branch.
 */
const readerScript = (langs: readonly string[]) => `<script>(function(){
var T=document.getElementById("wd-slides"),f=T.content.firstElementChild,LANGS=${JSON.stringify(langs).replace(/</g, "\\u003c")},ready=false,slides=0;
function slideInHash(){var n=parseInt((location.hash.match(/^#\\/(\\d+)/)||[])[1],10);return n>0&&n<10000?n:0}
function whole(n,max){return typeof n==="number"&&n%1===0&&n>=1&&n<=max}
function text(s,max){return typeof s==="string"&&s.length<=max}
function tell(name,detail){window.dispatchEvent(new CustomEvent(name,{detail:detail}))}
var mode=new URLSearchParams(location.search).get("mode");
f.name=JSON.stringify({slide:slideInHash(),mode:/^(web|present|read)$/.test(mode)?mode:""});
T.replaceWith(f);
f.focus();
window.addEventListener("focus",function(){setTimeout(function(){if(document.activeElement===document.body)f.focus()})});
window.addEventListener("hashchange",function(){var n=slideInHash();if(n&&window.webdeck&&n!==window.webdeck.index)f.contentWindow.postMessage({type:"wd:go",slide:n},"*")});
function state(d){
if(!whole(d.slide,9999)||!whole(d.total,9999)||d.slide>d.total||typeof d.mode!=="string"||!/^[a-z]{1,16}$/.test(d.mode))return;
var before=window.webdeck&&window.webdeck.index;
window.webdeck={index:d.slide,mode:d.mode};
slides=d.total;document.documentElement.style.setProperty("--wd-slides",slides);
if(location.hash!=="#/"+d.slide)history.replaceState(null,"","#/"+d.slide);
if(!ready){
ready=true;
// Given again only where it is missing: taking it from slides that have it would make the pages for paper as the page opens. A control out here that the reader is in keeps it.
if(d.focus===false&&(document.activeElement===f||document.activeElement===document.body)){f.blur();f.focus()}
tell("webdeck:ready")
}else if(before!==d.slide)tell("webdeck:slidechange",{index:d.slide-1})
}
window.addEventListener("message",function(e){
var d=e.data;if(e.source!==f.contentWindow||!d||typeof d!=="object")return;
if(d.type==="wd:state")state(d);
else if(d.type==="wd:pages"){if(whole(d.pages,${MOST_PAGES})&&slides&&d.pages>=slides)document.documentElement.style.setProperty("--wd-pages",d.pages)}
else if(d.type==="wd:scroll"){if(typeof d.p==="number"&&d.p>=0&&d.p<=100)tell("webdeck:scroll",{p:d.p})}
else if(d.type==="wd:click"){if(text(d.track,40)&&text(d.url,2000)&&text(d.href,200)&&typeof d.download==="boolean")tell("webdeck:click",{track:d.track,url:d.url,href:d.href,download:d.download})}
else if(d.type==="wd:app"){if(text(d.url,10000)&&${APPS}.test(d.url))location.assign(d.url)}
else if(d.type==="wd:lang"){if(LANGS.indexOf(d.lang)>=0)location.assign(location.pathname+"?lang="+encodeURIComponent(d.lang))}
})})()</script>`;

/** What names the page in a tab and in a chat app's preview of the link. The builder escaped each value. */
const NAMES = /<title>[^<]*<\/title>|<meta (?:name|property)="(?:description|og:[a-z_]+)" content="[^"]*">/g;

/**
 * The page a reader gets: Allpage's own, with the slides in a sandboxed frame that fills it. The document is part of the
 * page rather than at an address of its own, so it costs no second request and there is nothing else to open.
 * Fullscreen is allowed to any origin ("*"): the frame has none, and WebKit and Firefox refuse it when only its own is named.
 * `end` goes last into the slides' document, `head` into the page around it; both are built by the server.
 */
export function slidesReader(o: { html: string; lang: string; title: string; langs: readonly string[]; end: string; head: string }): string {
  const start = Math.max(0, o.html.indexOf(HEAD));
  const names = o.html.slice(start, Math.max(start, o.html.indexOf(SLIDES))).match(NAMES)?.join("\n") ?? `<title>${esc(o.title)}</title>`;
  const at = o.html.indexOf(HEAD);
  const framed = at < 0 ? FRAMED_HEAD + o.html : o.html.slice(0, at + HEAD.length) + FRAMED_HEAD + o.html.slice(at + HEAD.length);
  const doc = injectBodyEnd(framed, o.end + FRAMED_END);
  return `<!doctype html><html lang="${esc(o.lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${names}
<meta name="robots" content="noindex">
<style>html,body{margin:0;overflow:hidden}iframe{position:fixed;inset:0;width:100%;height:100%;border:0}@page{size:1280px 720px;margin:0}@media print{html,body{overflow:visible}iframe{position:static;display:block;width:1280px;height:calc(720px*var(--wd-pages,var(--wd-slides,1)))}}</style>${o.head}</head>
<body><template id="wd-slides"><iframe id="wd-frame" title="${esc(o.title)}" sandbox="${SANDBOX}" allow="fullscreen *" srcdoc="${esc(doc)}"></iframe></template>${readerScript(o.langs)}</body></html>`;
}
