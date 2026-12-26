// Temporary: what a browser says of its device. Every page that is opened tells it, on its own and from inside a sandboxed frame.
import { createServer } from "node:http";
const RULE = `function phone(){var ua=navigator.userAgent,small=Math.min(screen.width,screen.height)<600;return /iPhone|iPod/.test(ua)||small&&(/Android|OpenHarmony/.test(ua)||navigator.maxTouchPoints>1&&/Macintosh|X11; Linux/.test(ua))}`;
const TELL = `${RULE};function tell(){var m=function(q){return matchMedia(q).matches},u=navigator.userAgentData;return {phone:phone(),ua:navigator.userAgent,platform:navigator.platform,mobile:u?u.mobile+" "+u.platform:"none",touch:navigator.maxTouchPoints,screen:screen.width+"x"+screen.height,inner:innerWidth+"x"+innerHeight,dpr:devicePixelRatio,pointer:m("(pointer: fine)")?"fine":m("(pointer: coarse)")?"coarse":"none",hover:m("(hover: hover)"),mouse:m("(hover: hover) and (pointer: fine)")}}`;
const frame = `<script>${TELL};parent.postMessage(tell(),"*");addEventListener("resize",function(){parent.postMessage(tell(),"*")})</script>`;
createServer((q, r) => {
  const u = new URL(q.url, "http://x");
  if (u.pathname === "/tell") { console.log(`N ${u.searchParams.get("d")} | ${u.searchParams.get("v")}`); r.end(); return; }
  r.setHeader("content-type", "text/html");
  r.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body>device<iframe id="f" sandbox="allow-scripts" srcdoc="${frame.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}"></iframe><script>${TELL};window.tell=tell;window.framed=null;
var d=new URLSearchParams(location.search).get("d");function send(w,v){fetch("/tell?d="+encodeURIComponent(d+" "+w)+"&v="+encodeURIComponent(JSON.stringify(v)))}
addEventListener("message",function(e){window.framed=e.data;send("frame",e.data)});send("page",tell())</script>`);
}).listen(8099, () => console.log("ready"));
