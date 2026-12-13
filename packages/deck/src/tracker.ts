// Buyer-side tracking script. Injected at publish/serve time; subscribes to the
// runtime's `webdeck:slidechange` event and beacons batched events to /api/t.
// It is a *subscriber* of the runtime, never a dependency of it, and is skipped
// entirely for the deck's owner.
export type TrackerConfig = {
  endpoint: string;      // e.g. "/api/t"
  slug: string;
  version: number;
  owner?: boolean;       // true → do not report
  pollUrl?: string;      // e.g. "/api/p/{slug}/version"
  pollMs?: number;       // default 60s
  labels?: { updated: string; reload: string };
  email?: string;       // email captured by the gate, attached to the visitor
};

export function trackerScript(cfg: TrackerConfig): string {
  // Config values come from visitors (the gate's email): no "<", so none can close this script element.
  const config = JSON.stringify({ pollMs: 60000, labels: { updated: "This proposal was updated", reload: "Reload" }, ...cfg }).replace(/</g, "\\u003c");
  return `<script data-webdeck-tracker>(function(){
var C=${config};
if(C.owner){console.debug("[webdeck] owner view, tracking off");}
function rid(){try{var a=new Uint8Array(12);crypto.getRandomValues(a);return Array.prototype.map.call(a,function(b){return("0"+b.toString(16)).slice(-2)}).join("")}catch(e){return String(Date.now())+Math.random().toString(16).slice(2)}}
var vid=null;try{vid=localStorage.getItem("wd_vid");if(!vid){vid=rid();localStorage.setItem("wd_vid",vid)}}catch(e){vid=rid()}
var sid=rid(),q=[],timer=null,entered=Date.now(),cur=null,maxScroll=0;
var src=(new URLSearchParams(location.search).get("s"))||(/whatsapp/i.test(document.referrer)?"wa":document.referrer?"ref":"direct");
function push(type,data){var e={t:type,ts:Date.now()};if(data)for(var k in data)e[k]=data[k];q.push(e);if(!timer)timer=setTimeout(flush,4000)}
function flush(sync){clearTimeout(timer);timer=null;if(!q.length||C.owner){q=[];return}
var body=JSON.stringify({slug:C.slug,v:C.version,vid:vid,sid:sid,src:src,lang:navigator.language,dl:document.documentElement.lang,sw:screen.width,sh:screen.height,tz:(Intl.DateTimeFormat().resolvedOptions()||{}).timeZone,mode:(window.webdeck&&window.webdeck.mode)||"",em:C.email||undefined,ev:q});q=[];
if(navigator.sendBeacon&&(sync||body.length<60000)){try{navigator.sendBeacon(C.endpoint,new Blob([body],{type:"text/plain"}));return}catch(e){}}
try{fetch(C.endpoint,{method:"POST",body:body,keepalive:true,headers:{"content-type":"text/plain"}})}catch(e){}}
function enter(i){cur=i;entered=Date.now();push("enter",{s:i})}
function leave(){if(cur==null)return;push("leave",{s:cur,d:Date.now()-entered,sc:maxScroll});}
push("open",{ref:document.referrer.slice(0,200)});
function start(){var i=(window.webdeck&&window.webdeck.index)||1;enter(i)}
if(window.webdeck)start();else window.addEventListener("load",start);
window.addEventListener("webdeck:slidechange",function(e){var d=e.detail||{};if(cur!=null&&cur!==d.index+1){push("leave",{s:cur,d:d.dwellMs!=null?d.dwellMs:Date.now()-entered,sc:maxScroll})}enter(d.index+1)});
document.addEventListener("visibilitychange",function(){if(document.hidden){leave();flush(true)}else{entered=Date.now();if(cur!=null)push("enter",{s:cur})}});
window.addEventListener("pagehide",function(){leave();push("close");flush(true)});
window.addEventListener("scroll",function(){var h=document.documentElement;var p=Math.round((h.scrollTop+innerHeight)/h.scrollHeight*100);if(p>maxScroll)maxScroll=Math.min(100,p)},{passive:true});
window.addEventListener("webdeck:scroll",function(e){var p=e.detail&&e.detail.p;if(typeof p==="number"&&isFinite(p)&&p>maxScroll)maxScroll=Math.min(100,p)});
document.addEventListener("click",function(e){var a=e.target.closest&&e.target.closest("[data-track],a[href]");if(!a)return;var act=a.getAttribute("data-track")||(/wa\\.me|whatsapp/.test(a.href)?"whatsapp":/\\.pdf(\\?|$)/.test(a.href)||a.hasAttribute("download")?"pdf":/^mailto:/.test(a.href)?"email":/^tel:/.test(a.href)?"tel":null);if(act){push("click",{a:act,h:(a.getAttribute("href")||"").slice(0,200)});flush()}},true);
setInterval(function(){if(q.length)flush()},15000);
if(C.pollUrl){setInterval(function(){fetch(C.pollUrl,{cache:"no-store"}).then(function(r){return r.json()}).then(function(j){if(j&&j.version&&j.version!==C.version&&!document.getElementById("wd-update")){var b=document.createElement("div");b.id="wd-update";b.style.cssText="position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:9999;background:#111;color:#fff;padding:10px 16px;border-radius:99px;font:13px system-ui,sans-serif;display:flex;gap:12px;align-items:center;box-shadow:0 6px 24px rgba(0,0,0,.25)";b.innerHTML=C.labels.updated+' <button style="all:unset;cursor:pointer;text-decoration:underline">'+C.labels.reload+"</button>";b.querySelector("button").onclick=function(){location.reload()};document.body.appendChild(b)}}).catch(function(){})},C.pollMs)}
})();</script>`;
}
