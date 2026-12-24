// Buyer-side tracking script. Injected at serve time into the page around the framed content, which passes on what
// happens in the frame as `webdeck:*` events; beacons them in batches to `endpoint`. The content itself never gets the
// visitor's ID or the pass. Skipped entirely for the deck's owner.
// A page that closes gets "pagehide" and then "hidden", or was hidden long before: `reading` lets a stretch end only once, and none begin while the page is hidden.
// "load" may come before the slides say which one they opened at ("webdeck:ready"): the time then goes on, on that slide.
export type TrackerConfig = {
  endpoint: string;      // e.g. "/p/{slug}/visit"
  visit: string | null;  // the server's pass for this one visit; null (the deck's owner) → do not report
  version: number;
  pollUrl?: string;      // e.g. "/api/p/{slug}/version"
  pollMs?: number;       // default 60s
  labels?: { updated: string; reload: string };
};

export function trackerScript(cfg: TrackerConfig): string {
  // No "<", so no config value can close this script element.
  const config = JSON.stringify({ pollMs: 60000, labels: { updated: "This proposal was updated", reload: "Reload" }, ...cfg }).replace(/</g, "\\u003c");
  return `<script data-webdeck-tracker>(function(){
var C=${config};
if(!C.visit){console.debug("[webdeck] owner view, tracking off");}
function rid(){try{var a=new Uint8Array(12);crypto.getRandomValues(a);return Array.prototype.map.call(a,function(b){return("0"+b.toString(16)).slice(-2)}).join("")}catch(e){return String(Date.now())+Math.random().toString(16).slice(2)}}
var vid=null;try{vid=localStorage.getItem("wd_vid");if(!vid){vid=rid();localStorage.setItem("wd_vid",vid)}}catch(e){vid=rid()}
var q=[],timer=null,entered=Date.now(),cur=null,reading=false,maxScroll=0;
var src=(new URLSearchParams(location.search).get("s"))||(/whatsapp/i.test(document.referrer)?"wa":document.referrer?"ref":"direct");
function push(type,data){var e={t:type,ts:Date.now()};if(data)for(var k in data)e[k]=data[k];q.push(e);if(!timer)timer=setTimeout(flush,4000)}
function flush(sync){clearTimeout(timer);timer=null;if(!q.length||!C.visit){q=[];return}
var body=JSON.stringify({token:C.visit,v:C.version,vid:vid,src:src,lang:navigator.language,dl:document.documentElement.lang,sw:screen.width,sh:screen.height,tz:(Intl.DateTimeFormat().resolvedOptions()||{}).timeZone,mode:(window.webdeck&&window.webdeck.mode)||"",ev:q});q=[];
if(navigator.sendBeacon&&(sync||body.length<60000)){try{navigator.sendBeacon(C.endpoint,new Blob([body],{type:"text/plain"}));return}catch(e){}}
try{fetch(C.endpoint,{method:"POST",body:body,keepalive:true,headers:{"content-type":"text/plain"}})}catch(e){}}
function enter(i){cur=i;reading=!document.hidden;entered=Date.now();push("enter",{s:i})}
function leave(){if(!reading)return;reading=false;push("leave",{s:cur,d:Date.now()-entered,sc:maxScroll});}
push("open",{ref:document.referrer.slice(0,200)});
function start(){var i=(window.webdeck&&window.webdeck.index)||1;if(cur==null)enter(i);else cur=i}
window.addEventListener("webdeck:ready",start);window.addEventListener("load",start);
window.addEventListener("webdeck:slidechange",function(e){var d=e.detail||{};leave();enter(d.index+1)});
document.addEventListener("visibilitychange",function(){if(document.hidden){leave();flush(true)}else if(cur!=null)enter(cur)});
window.addEventListener("pagehide",function(){leave();push("close");flush(true)});
window.addEventListener("webdeck:scroll",function(e){var p=e.detail&&e.detail.p;if(typeof p==="number"&&isFinite(p)&&p>maxScroll)maxScroll=Math.min(100,p)});
window.addEventListener("webdeck:click",function(e){var c=e.detail,act=c.track||(/wa\\.me|whatsapp/.test(c.url)?"whatsapp":/\\.pdf(\\?|$)/.test(c.url)||c.download?"pdf":/^mailto:/.test(c.url)?"email":/^tel:/.test(c.url)?"tel":null);if(act){push("click",{a:act,h:c.href});flush()}});
setInterval(function(){if(q.length)flush()},15000);
if(C.pollUrl){setInterval(function(){fetch(C.pollUrl,{cache:"no-store"}).then(function(r){return r.json()}).then(function(j){if(j&&j.version&&j.version!==C.version&&!document.getElementById("wd-update")){var b=document.createElement("div");b.id="wd-update";b.style.cssText="position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:9999;background:#111;color:#fff;padding:10px 16px;border-radius:99px;font:13px system-ui,sans-serif;display:flex;gap:12px;align-items:center;box-shadow:0 6px 24px rgba(0,0,0,.25)";b.innerHTML=C.labels.updated+' <button style="all:unset;cursor:pointer;text-decoration:underline">'+C.labels.reload+"</button>";b.querySelector("button").onclick=function(){location.reload()};document.body.appendChild(b)}}).catch(function(){})},C.pollMs)}
})();</script>`;
}
