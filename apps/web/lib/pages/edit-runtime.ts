import { differing, RUN_MARK, SPACE } from "./text-messages";

/**
 * Runs in the page inside the studio's preview, for somebody who may edit: says which words the pointer is on, and shows
 * the new ones after they were changed. It draws nothing and saves nothing. The page's scripts run beside it, so the
 * studio takes what it says as a hint only (text-messages.ts).
 *
 * To the studio: wd:words (what is under the pointer; `tapped` when it was pressed here), wd:no-words, wd:ready.
 * From it: wd:hello (asks for wd:ready), wd:edit (whether editing is on), wd:look, wd:press, wd:wheel (all at a point), wd:put (new words of a run).
 */
export const EDIT_RUNTIME = String.raw`(function(){
var studio=parent.parent,on=false,over=false;
if(studio===parent)return;
function send(m){studio.postMessage(m,"*")}
var differing=${differing.toString()};
function flat(s){return s.replace(/${SPACE}+/g," ").replace(/^ | $/g,"")}
function kids(e){return Array.prototype.filter.call(e.childNodes,function(n){return n.nodeType===3&&/\S/.test(n.data)})}
function inside(r,x,y){return x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom}
function linked(e){return!!(e&&e.closest&&e.closest("a[href]"))}
function leaves(e){var a=e.closest&&e.closest("a[href]");if(!a)return null;var h=a.getAttribute("href"),u;try{u=new URL(h,location.href)}catch(x){return null}return u.protocol==="javascript:"||h.indexOf("#")>=0&&u.href.split("#")[0]===location.href.split("#")[0]?null:u.href}
function words(e,x,y){
if(!e||e.nodeType!==1)return null;
var list=kids(e),range=document.createRange(),c=getComputedStyle(e),high=parseFloat(c.lineHeight)||0;
for(var i=0;i<list.length;i++){
range.selectNodeContents(list[i]);
// a line reaches as far as its line height: between two lines the pointer is still on the words
var rects=Array.prototype.slice.call(range.getClientRects(),0,200).map(function(r){var more=Math.max(0,high-r.height)/2;return{left:r.left,right:r.right,top:r.top-more,bottom:r.bottom+more}});
if(!rects.some(function(r){return inside(r,x,y)}))continue;
var shown=flat(list[i].data);
return{type:"wd:words",shown:shown,runs:(e.getAttribute("${RUN_MARK}")||"").split(",").filter(Boolean).map(Number),nth:list.slice(0,i).filter(function(n){return flat(n.data)===shown}).length,
lines:rects.map(function(r){return[r.left,r.top,r.right-r.left,r.bottom-r.top]}),size:parseFloat(c.fontSize),weight:parseFloat(c.fontWeight),href:leaves(e)}
}
if(e.tagName==="CANVAS"){var b=e.getBoundingClientRect();return{type:"wd:words",shown:"",runs:[],nth:0,lines:[[b.left,b.top,b.width,b.height]],size:16,weight:400,href:null}}
return null
}
function look(e,x,y){var m=words(e,x,y);if(m){over=true;send(m)}else if(over){over=false;send({type:"wd:no-words"})}}
addEventListener("mousemove",function(e){look(e.target,e.clientX,e.clientY)},true);
function tap(e,at,keys){
var away=e.closest&&leaves(e);
if(away&&(!on||keys))return false;
var m=words(e,at.clientX,at.clientY);
if(m){m.tapped=true;send(m)}
return!!(away||(on&&!keys&&m&&linked(e)))
}
var finger=null,late=0;
addEventListener("click",function(e){
if(!e.isTrusted)return;
clearTimeout(late);
if(tap(e.target,e,e.ctrlKey||e.metaKey))e.preventDefault()
},true);
// Safari on an iPhone sends no click for a tap on plain words
addEventListener("touchstart",function(e){finger=e.isTrusted&&e.touches.length===1?e.touches[0]:null},{capture:true,passive:true});
addEventListener("touchend",function(e){
var t=e.changedTouches[0],from=finger;finger=null;clearTimeout(late);
if(from&&Math.abs(t.clientX-from.clientX)<10&&Math.abs(t.clientY-from.clientY)<10)late=setTimeout(function(){tap(e.target,t,false)},400)
},{capture:true,passive:true});
function press(x,y,edit){
var e=document.elementFromPoint(x,y);
if(!e||leaves(e)||(edit&&linked(e)))return;
var sx=scrollX,sy=scrollY,h=location.hash;
var pin=edit?function(){if(scrollX!==sx||scrollY!==sy)scrollTo({left:sx,top:sy,behavior:"instant"})}:null;
if(pin)addEventListener("scroll",pin,true);
["pointerdown","mousedown","pointerup","mouseup","click"].forEach(function(t){
var C=t.indexOf("pointer")===0?PointerEvent:MouseEvent;
e.dispatchEvent(new C(t,{bubbles:true,cancelable:true,composed:true,view:window,clientX:x,clientY:y,detail:1}))
});
if(pin){
if(location.hash!==h&&typeof history!=="undefined"&&history.replaceState)try{history.replaceState(null,"",h||location.pathname+location.search)}catch(ex){}
pin();
setTimeout(function(){pin();removeEventListener("scroll",pin,true)},60)
}
}
function wheel(x,y,dx,dy){
for(var e=document.elementFromPoint(x,y);e&&e!==document.body&&e!==document.documentElement;e=e.parentElement){
var c=getComputedStyle(e);
if(dy&&/auto|scroll/.test(c.overflowY)&&(dy<0?e.scrollTop>0:e.scrollTop+e.clientHeight<e.scrollHeight-1)||dx&&/auto|scroll/.test(c.overflowX)&&(dx<0?e.scrollLeft>0:e.scrollLeft+e.clientWidth<e.scrollWidth-1)){e.scrollBy({left:dx,top:dy,behavior:"instant"});return}
}
scrollBy({left:dx,top:dy,behavior:"instant"})
}
function put(d){
Array.prototype.forEach.call(document.querySelectorAll('[${RUN_MARK}]'),function(e){
if(e.getAttribute("${RUN_MARK}").split(",").indexOf(String(d.run))<0)return;
var n=kids(e).filter(function(n){return flat(n.data)===d.was})[d.nth];
if(!n)return;
// the same pieces stay as in what is stored: line breaks count where a page shows them
var all=n.data.match(/${SPACE}+|[^]/g),lead=flat(all[0])?"":all.shift(),tail=flat(all[all.length-1])?"":all.pop(),c=differing(all.map(function(p){return flat(p)?p:" "}),d.text);
n.data=lead+all.slice(0,c.first).join("")+d.text.slice(c.from,c.to)+all.slice(c.last).join("")+tail
})
}
addEventListener("message",function(e){
if(e.source!==studio)return;
var d=e.data;
if(!d)return;
if(d.type==="wd:hello")send({type:"wd:ready"});
else if(d.type==="wd:edit")on=d.on===true;
else if(d.type==="wd:look")look(document.elementFromPoint(d.x,d.y),d.x,d.y);
else if(d.type==="wd:press")press(d.x,d.y,d.edit===true);
else if(d.type==="wd:wheel")wheel(d.x,d.y,d.dx,d.dy);
else if(d.type==="wd:put")put(d)
});
send({type:"wd:ready"})
})()`;
