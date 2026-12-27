// Paper for a free page. A frame does not go on on the next sheet: a browser cuts it off, or cuts through its lines. So the page's
// document keeps a copy of itself for paper, in a frame of its own that nobody sees: as wide as a sheet, everything in it opened
// up, and nothing left standing on the edge of a sheet. On paper the copy takes the place of the page, and the page around (frameWrapper) is
// told how many sheets it is high. The copy is made of the page as it stands, with what the reader filled in, and runs no script but this file's.

import { isZh } from "@/lib/privacy-note";
import { ON_PHONE } from "./phone";

/** Of paper, whatever a page asks for: a script in it must not make a reader print without end. */
export const MOST_PAGES = 2000;

/** How long pictures are waited for, in milliseconds: once by the page before it makes its first copy, once by a copy. One that never answers counts as missing after that. */
const PATIENCE = 5000;

/** The height of the line below, which the page around takes from the first sheet. */
export const UNFINISHED = 24;
/**
 * Stands above the page on paper while the copy is not made yet or lacks something, and then the page itself is printed. It is in the page around, so it
 * covers nothing. Until the page around has heard of the sheets there is one, as the browser makes it: there the page becomes a little smaller, and all that would fit without the line still does.
 */
export const unfinishedPaper = (lang: string) => {
  const zh = isZh(lang);
  // theme-lint:off — black on white paper
  return {
    head: `<style>#wd-unfinished{display:none}@media print{#wd-unfinished{display:block;box-sizing:border-box;flex:none;height:${UNFINISHED}px;padding:0 8px;overflow:hidden;white-space:nowrap;background:#fff;color:#000;font:12px/${UNFINISHED}px system-ui,sans-serif}#wd-frame{top:${UNFINISHED}px!important;width:calc(100% / .93)!important;height:calc(100% + 16px)!important;margin-bottom:-40px;transform:scale(.93);transform-origin:0 0}}</style>`,
    body: `<div id="wd-unfinished" lang="${zh ? "zh-CN" : "en"}" dir="ltr">${zh ? "这份内容还不完整，请等几秒再打印一次。" : "This copy is incomplete. Please wait a few seconds and print again."}</div>`,
  };
  // theme-lint:on
};

/** Runs `first` when the reader reaches for the browser's menu or a shortcut: once printing begins it is too late to tell the page around how many sheets there are. */
export const REACHED = `document.documentElement.addEventListener("mouseleave",first);
addEventListener("blur",first);
addEventListener("keydown",function(e){if(e.key==="Control"||e.key==="Meta"||e.ctrlKey||e.metaKey)first()},true);`;

/** The copy is made while the page is read, on the same thread, so all work on it is done a few milliseconds at a time. */
const SLICED = `var todo=null,channel=new MessageChannel();
channel.port1.onmessage=function(){var f=todo;todo=null;if(f)f()};
function later(f){todo=f;channel.port2.postMessage(0)}
function run(list,f,done){var i=0;(function go(){for(var end=performance.now()+6;i<list.length&&performance.now()<end;)f(list[i++]);later(i<list.length?go:done)})()}`;

/** Runs in the copy. W and H are what a sheet has room for; from the top of one sheet to the top of the next it is STEP. */
const COPY = String.raw`(function(){
var W,H,STEP,root,body,begun,late,waited,screens,nodes,range=document.createRange();
${SLICED}
function each(list,f){Array.prototype.forEach.call(list,f)}
function all(){return body.querySelectorAll("*")}
function set(e,css){for(var k in css)e.style.setProperty(k,css[k],"important")}
function says(e){return !!e.textContent.trim()||!!e.querySelector("img,svg,canvas,video,input")}

// What depends on the window is settled once, for a window of one sheet: the frame becomes as high as all of them.
function applies(q){return matchMedia(q.replace(/\bprint\b/gi,"all").replace(/\bscreen\b/gi,"speech")).matches}
function settled(css,own){
css=css.replace(/(-?\d*\.?\d+)[sld]?v(h|b|min|max)\b/g,function(m,n,u){return n*(u==="min"?Math.min(W,H):u==="max"?Math.max(W,H):H)/100+"px"});
return own?css.replace(/(height:\s*)(\d*\.?\d+)%/g,function(m,p,n){return p+n*H/100+"px"}):css
}
// What the page makes as high as the window, by rule or by itself.
var SCREEN=/(^|[ ;]|min-)height:[^;]*vh/;
function screen(e){return screens.some(function(s){try{return s===e||e.matches(s)}catch(x){return false}})}
function rules(list){each(list,function(r){
if(r.media&&r.cssRules)r.media.mediaText=applies(r.media.mediaText)?"all":"not all";
if(r.style&&r.selectorText){var own=false;try{own=root.matches(r.selectorText)}catch(e){}var was=r.style.cssText,now=settled(was,own);if(now!==was)r.style.cssText=now;if(SCREEN.test(was))screens.push(r.selectorText)}
if(r.cssRules)rules(r.cssRules)
})}
function settle(){
each(document.styleSheets,function(s){
if(s.media.mediaText&&s.ownerNode)s.ownerNode.media=applies(s.media.mediaText)?"all":"not all";
var list;try{list=s.cssRules}catch(e){return}rules(list)
});
each(document.querySelectorAll("[style]"),function(e){var was=e.style.cssText,now=settled(was,e===root);if(now!==was)e.style.cssText=now;if(SCREEN.test(was))screens.push(e)})
}

// What keeps its place on the screen while the rest scrolls would lie over the words of one sheet: it goes where it stands in the page.
function unpin(done){
var backs=[];
run(all(),function(e){
var c=getComputedStyle(e),r=e.getBoundingClientRect();
if(c.position==="sticky")set(e,{position:"relative",inset:"auto"});
else if(c.position==="absolute"&&(!e.offsetParent||e.offsetParent===body&&getComputedStyle(body).position==="static"))set(e,{top:r.top-parseFloat(c.marginTop)+"px",bottom:"auto",height:c.height});
else if(c.position==="fixed"&&c.display!=="none"){
if(c.visibility==="hidden"||c.opacity<.1||r.bottom<=0||r.right<=0||r.top>=H||r.left>=W)set(e,{display:"none"});
else if(says(e))set(e,{position:"static",transform:"none"});
else{set(e,{position:"absolute"});if(r.height>H*.9)backs.push(e)}
}},function(){done(backs)})
}

// What scrolls inside the page is shown whole.
function unroll(done){
run(all(),function(e){
var c=getComputedStyle(e),scrolls=/auto|scroll/;
if(e.tagName==="TEXTAREA"){if(e.scrollHeight>e.clientHeight)set(e,{height:e.scrollHeight+4+"px"});return}
if(scrolls.test(c.overflowX)&&e.scrollWidth>e.clientWidth+1&&e.clientWidth>1){
if(/^pre/.test(c.whiteSpace)||e.querySelector("pre")){set(e,{"white-space":"pre-wrap","overflow-wrap":"anywhere"});each(e.querySelectorAll("pre,code"),function(x){set(x,{"white-space":"pre-wrap","overflow-wrap":"anywhere"})})}
if(e.scrollWidth>e.clientWidth+1){if(/flex/.test(c.display)&&e.scrollWidth>2*e.clientWidth)set(e,{"flex-wrap":"wrap"});else{var z=e.clientWidth/e.scrollWidth;set(e,{"box-sizing":"border-box",width:e.offsetWidth/z+"px","max-width":"none",zoom:z});if(e.scrollWidth>e.clientWidth+1)set(e,{overflow:"visible"})}}
}
if(scrolls.test(c.overflowY)&&e.scrollHeight>e.clientHeight+1&&e.clientHeight>1)
for(var a=e;a;a=a.parentElement)set(a,{height:"auto","max-height":"none",overflow:"visible"})
},function(){fit(1,4,done)})
}
// As small as it takes for the last column to be on the paper: small letters are better than none.
function fit(z,turns,done){
var right=W;
run(nodes,function(o){read(o).forEach(function(l){var x=l.right;for(var a=l.e;x>right&&a&&a!==body;a=a.parentElement)if(getComputedStyle(a).overflowX!=="visible")x=Math.min(x,a.getBoundingClientRect().right);right=Math.max(right,x)})},function(){
if(right<=W+1||!turns)return done();
z*=W/right;set(body,{zoom:z});fit(z,turns-1,done)
})
}

// The texts and pictures of the page, in nodes. Each knows where it began and ended when it was last read.
function add(n){var o={n:n,text:n.nodeType===3,low:0,foot:0};o.e=o.text?n.parentElement:n;nodes.push(o);return o}
function gather(done){
var found=[],n,w=document.createTreeWalker(body,5,function(n){
if(n.nodeType===3)return n.data.trim()?1:3;
return /^(script|style|template|title)$/i.test(n.tagName)?2:/^(img|svg|canvas|video|input|select|textarea|button)$/i.test(n.tagName)?1:3
});
while(n=w.nextNode())found.push(n);
run(found,function(n){var text=n.nodeType===3;if(!(text&&n.parentElement.closest("svg,button,select,textarea"))&&getComputedStyle(text?n.parentElement:n).visibility!=="hidden")add(n)},done)
}
// The lines of a text, or the picture.
function read(o){
var out=[],list;o.low=Infinity;o.foot=0;
if(o.text){range.selectNodeContents(o.n);list=range.getClientRects()}else list=[o.n.getBoundingClientRect()];
each(list,function(r){if(r.width>.5&&r.height>.5){o.low=Math.min(o.low,r.top);o.foot=Math.max(o.foot,r.bottom);out.push({n:o.n,e:o.e,text:o.text,top:r.top,bottom:r.bottom,right:r.right})}});
return out
}

// Moves e down until it begins at y.
function move(e,y){
var row=e.closest("tr"),part=row&&/^table-(row|cell)/.test(getComputedStyle(e).display);
for(var i=0;i<4;i++){
var by=y-(part?row.cells[0]||row:e).getBoundingClientRect().top;
if(part){if(i)return;each(row.cells,function(c){set(c,{"padding-top":parseFloat(getComputedStyle(c).paddingTop)+by+"px"})});return}
if(by<.5)return;
if(getComputedStyle(e).display==="inline")set(e,{display:"inline-block"});
set(e,{"margin-top":parseFloat(getComputedStyle(e).marginTop)+by+"px"})
}}
// The largest part of the page around a line that can go to the next sheet as a whole without leaving much of this one empty.
function whole(l,start){
var best=l.text?null:l.e;
for(var a=l.e;a&&a!==body;a=a.parentElement){
var c=getComputedStyle(a),r=a.getBoundingClientRect(),kept=/avoid/.test(c.breakInside);
if(/^(inline|contents|table-(row|header|footer)-group)$/.test(c.display))continue;
if(r.top<=start+2||r.height>H||r.height>H*.3&&!kept)break;
best=a
}
var before=best&&best.previousElementSibling;
if(before&&/^H[1-6]$/.test(before.tagName)&&before.getBoundingClientRect().top>start+2&&!best.closest("tr"))best=before;
return best
}
// What stands beside e in a row, and as high, goes with it: a row of cards stays a row.
function row(e){
var r=e.getBoundingClientRect(),up=e.parentElement;
return /flex|grid/.test(getComputedStyle(up).display)?Array.prototype.filter.call(up.children,function(x){var q=x.getBoundingClientRect();return x===e||Math.abs(q.top-r.top)<2&&Math.abs(q.height-r.height)<2}):[e]
}
// Breaks a long text before the line that stands on the edge.
function split(l,y){
var n=l.n,lo=0,hi=n.length-1;
function top(i){range.setStart(n,i);range.setEnd(n,i+1);var r=range.getClientRects();return r.length?r[r.length-1].bottom:null}
while(lo<hi){var mid=lo+hi>>1,t=null;for(var i=mid;i<=hi&&t===null;i++)t=top(i);if(t!==null&&t<l.bottom-1)lo=mid+1;else hi=mid}
var rest=n.splitText(lo),gap=document.createElement("span");gap.setAttribute("data-wd-gap","");
set(gap,{display:"block",height:"0",margin:"0",padding:"0",border:"0"});
rest.parentNode.insertBefore(gap,rest);
range.selectNodeContents(rest);var r=range.getClientRects()[0];
if(r)set(gap,{height:Math.max(0,y-r.top)+"px"});
return add(rest)
}

var PAGE=/^(page|always|left|right|recto|verso)$/;
// Where a sheet begins: where the page asks for it, and at a part as high as the window, which has a sheet to itself unless little stands above it.
function asked(done){
var out=[];
run(all(),function(e){
var c=getComputedStyle(e);if(c.display==="none")return;
var h=e.getBoundingClientRect().height;
// Columns cannot go on on the next sheet: whatever moves in one of them, the browser spreads the text over them anew.
if(c.columnCount!=="auto"||c.columnWidth!=="auto")set(e,h>H?{columns:"auto"}:{"break-inside":"avoid"});
// Nor can what is centred in a part higher than a sheet: it would move again on sheets that are done.
if(h>H){
if(c.display==="table-cell")set(e,{"vertical-align":"top"});
else if(/flex/.test(c.display)&&/^column/.test(c.flexDirection))set(e,{"justify-content":"flex-start"});
else if(/flex|grid/.test(c.display)){set(e,{"align-content":"start"});each(e.children,function(x){var a=getComputedStyle(x).alignSelf;if(/center|end|baseline/.test(a==="auto"?c.alignItems:a))set(x,{"align-self":"start"})})}
}
if(PAGE.test(c.breakBefore))out.push([e,2]);
else if(h>H*.9&&h<H+2&&screen(e)&&/^(static|relative)$/.test(c.position)&&!/^inline/.test(c.display))out.push([e,H/2]);
if(PAGE.test(c.breakAfter)){for(var a=e;a&&a!==body&&!a.nextElementSibling;)a=a.parentElement;if(a&&a!==body)out.push([a.nextElementSibling,2])}
},function(){done(out)})
}

function cut(done){
gather(function(){unroll(function(){
run(nodes,function(o){var r=!o.text&&o.n.getBoundingClientRect();if(r&&r.height>H)set(o.n,{zoom:H/r.height})},function(){asked(function(breaks){sheets(breaks,done)})})
})})
}
// Sheet by sheet. Things only ever move down, so what began below this sheet when it was last read need not be read for it.
function sheets(breaks,done){
nodes.forEach(function(o){o.low=0});
var k=1,live=nodes.slice(),until=Date.now()+60000;
function sheet(){
var start=(k-1)*STEP,edge=start+H,next=k*STEP,tried=new Map(),turns=0,near;
function crosses(l){return l.top<next-1&&l.bottom>edge+1&&(tried.get(l.n)||0)<3}
function find(){for(var i=0;i<near.length;i++){var l=read(near[i]).find(crosses);if(l)return l}}
function step(){
for(var end=performance.now()+6;performance.now()<end;){
var l=turns++<200&&find();
if(!l){
live=live.filter(function(o){return o.foot>next+1});
if(live.length&&k<${MOST_PAGES}&&Date.now()<until){k++;return later(sheet)}
return check()
}
var times=tried.get(l.n)||0,e=times<2?whole(l,start):null;tried.set(l.n,times+1);
if(e)row(e).forEach(function(x){move(x,next)});else if(l.text){var o=split(l,next);live.push(o);near.push(o)}
}
later(step)
}
breaks.some(function(b){var t=b[0].getBoundingClientRect().top;if(t<=start+b[1]||t>=next-1)return false;move(b[0],next);return true});
near=live.filter(function(o){return o.low<next+H/4});
run(near,read,step)
}
// How many sheets there are, and which of them still have words on their edge.
function check(){
var left=[],foot=1;
run(nodes,function(o){read(o).forEach(function(l){var n=Math.floor((l.bottom-H-1)/STEP)+1;if(n>0&&l.top<n*STEP-1&&left.indexOf(n)<0)left.push(n)});foot=Math.max(foot,o.foot)},function(){
done(Math.max(1,Math.ceil((foot-1)/STEP)),left)
})
}
sheet()
}

// In print a line can be a little higher or lower than here. Every text keeps its height, or that would add up from sheet to sheet.
function hold(done){
var list=[];
run(all(),function(e){
var c=getComputedStyle(e);
if(/^(block|list-item|table-cell|flow-root)$/.test(c.display)&&e.textContent.trim()&&!Array.prototype.some.call(e.children,function(x){return !x.hasAttribute("data-wd-gap")&&!/^(inline|none|contents)/.test(getComputedStyle(x).display)}))list.push([e,c.height])
},function(){run(list,function(x){set(x[0],{height:x[1]})},done)})
}

function begin(){
if(begun)return;
// Firefox can say that all has loaded before the frame has its size
if((Math.abs(innerWidth-W)>1||Math.abs(innerHeight-H)>1||!body.getBoundingClientRect().width)&&waited++<100){setTimeout(begin,20);return}
begun=true;clearTimeout(late);
settle();
unpin(function(backs){cut(function(pages,left){hold(function(){backs.forEach(function(e){set(e,{top:"0",bottom:"auto",height:pages*STEP+"px"})});parent.postMessage({type:"wd:copy",pages:pages,left:left},"*")})})})
}
function start(name){
var size=JSON.parse(name);W=size[0];H=size[1];STEP=size[2];
root=document.documentElement;body=document.body;begun=false;waited=0;screens=[];nodes=[];
clearTimeout(late);late=setTimeout(begin,${PATIENCE})
}
start(window.name);
addEventListener("load",function(){document.fonts.ready.then(begin)});
// A picture that comes after all may need room: the page has this frame do it over, with the pictures it has.
document.addEventListener("load",function(e){if(begun&&e.target.localName==="img")parent.postMessage({type:"wd:copy",late:true},"*")},true);
// The next copy goes into the same document, with the pictures that are already in it: for a new document, or a picture that has been in another one, Chrome asks for it again.
function picture(i){return i.closest("picture")||i}
function shows(p){return [p].concat(Array.prototype.slice.call(p.children)).map(function(e){return ["src","srcset","sizes","media","type"].map(function(k){return e.getAttribute(k)}).join("\n")}).join("\n")}
function same(to,from){
each(Array.prototype.slice.call(to.attributes),function(a){if(!from.hasAttribute(a.name))to.removeAttribute(a.name)});
each(from.attributes,function(a){if(to.getAttribute(a.name)!==a.value)to.setAttribute(a.name,a.value)})
}
addEventListener("message",function(e){
if(e.source!==parent||!e.data||typeof e.data.html!=="string")return;
var next=document.implementation.createHTMLDocument(""),have=new Map(),swaps=[];
next.open();next.write(e.data.html);next.close();
each(next.querySelectorAll("script,noscript"),function(x){x.remove()});
each(document.images,function(i){var p=picture(i),k=shows(p);if(have.has(k))have.get(k).push(p);else have.set(k,[p])});
each(Array.prototype.slice.call(next.images),function(i){
var p=picture(i),old=(have.get(shows(p))||[]).pop();if(!old)return;
same(old,p);if(old.localName==="picture")same(old.querySelector("img"),i);
var here=next.createElement("i");p.replaceWith(here);swaps.push([here,old])
});
document.replaceChild(next.documentElement,root);
swaps.forEach(function(x){x[0].replaceWith(x[1])});
start(e.data.name);
var left=1;function one(){if(!--left)document.fonts.ready.then(begin)}
each(document.images,function(i){if(!i.complete){left++;i.addEventListener("load",one);i.addEventListener("error",one)}});
// Fonts are asked for when the words are laid out
body.getBoundingClientRect();one()
})
})()`;

/** In the copy, after the page's own styles. An animation is over, and what only comes in as the reader scrolls is there. Letters are as wide as in print, or lines would break elsewhere there, and no scroll bar takes room beside them. */
const STILL = `*,*::before,*::after{text-rendering:geometricPrecision!important;animation-delay:0s!important;animation-duration:1ms!important;animation-iteration-count:1!important;animation-timeline:auto!important;transition:none!important;content-visibility:visible!important}html{overflow:hidden!important}body{overflow:visible!important}[data-wd-show]{opacity:1!important;transform:none!important;filter:none!important}`;

const quoted = (s: string) => JSON.stringify(s).replace(/</g, "\\u003c");

/** Runs in the page's document. */
export const PAPER_RUNTIME = String.raw`(function(){
var KEY="data-wd-paper",ready=null,coming=null,spare=null,since=0,edges=null,style=document.createElement("style"),sheet,pages=1,phone,
// dirty: something is not as it was copied. behind: the copy that is ready lacks something. missed: so does the one being made.
// fresh: something changed that is more than a clock going on.
dirty=true,behind=false,missed=false,fresh=false,hurry=false,open=false,timer=0,due=0,first=0,wait=300,rested=0,acted=-1e4,moves=new WeakSet(),hidden=new Set(),places=new Map();
${SLICED}
${ON_PHONE}
function each(list,f){Array.prototype.forEach.call(list,f)}
var SEEN="img,svg,canvas,video,input";
// What a part says, as one text. A picture counts as much as two lines.
function text(n){
if(n.nodeType===3)return n.data;
if(n.nodeType!==1||/^(script|style|link|meta|template)$/.test(n.localName))return "";
return Array.prototype.reduce.call(n.querySelectorAll(SEEN),function(t,e){return t+picture(e.src)},n.textContent+(n.matches(SEEN)?picture(n.src):""))
}
function picture(src){return ("\ufffc"+(src||"")).slice(-200).padEnd(200,"\ufffc")}
var PER={px:1,"in":96,cm:96/2.54,mm:96/25.4,q:96/101.6,pt:4/3,pc:16},NAMED={a3:[297,420],a4:[210,297],a5:[148,210],b4:[250,353],b5:[176,250],letter:[215.9,279.4],legal:[215.9,355.6],ledger:[279.4,431.8]};
function px(v){var m=/^(\d*\.?\d+)([a-z]*)$/i.exec(v||"");return !m?null:+m[1]===0?0:PER[m[2].toLowerCase()]?m[1]*PER[m[2].toLowerCase()]:null}
// A4 with the margins browsers give, unless the page has an @page of its own. In whole points, so that no sheet begins a little later than the one before.
// The page around prints without margins and they are left free here: of a sheet with margins Firefox takes some more for its footer.
function paper(){
var s=[792,1120,36,36,36,36];
function own(st){
var a=[],turn="";(st.getPropertyValue("size")||"").toLowerCase().split(/\s+/).forEach(function(w){if(NAMED[w])a=NAMED[w].map(function(n){return n*PER.mm});else if(w==="landscape"||w==="portrait")turn=w;else if(px(w))a.push(px(w))});
if(a.length===1)a.push(a[0]);if(!a.length&&turn)a=[792,1120];
if(turn)a.sort(function(x,y){return turn==="portrait"?x-y:y-x});
if(a.length)a.forEach(function(n,i){s[i]=Math.ceil(n/4-.01)*4});
["top","right","bottom","left"].forEach(function(k,i){var m=px(st.getPropertyValue("margin-"+k));if(m!==null)s[i+2]=Math.floor(m/4+.01)*4})
}
function walk(list){each(list,function(r){if(r.type===6){if(!r.selectorText)own(r.style)}else if(r.cssRules&&!(r.media&&!/print|all/i.test(r.media.mediaText)))walk(r.cssRules)})}
each(document.styleSheets,function(x){if(/screen/i.test(x.media.mediaText))return;var l;try{l=x.cssRules}catch(e){return}walk(l)});
return s[0]-s[3]-s[5]<200||s[1]-s[2]-s[4]<200||s[0]>4000||s[1]>6000?[792,1120,36,36,36,36]:s
}
function copy(done){
// in a document that loads nothing: here a copied picture would be fetched as soon as it no longer waits for the reader to scroll
var from=document.documentElement,to=document.implementation.createHTMLDocument("").importNode(from,true),a=from.querySelectorAll("*"),b=to.querySelectorAll("*"),css=function(s){return Array.prototype.map.call(s.cssRules,function(r){return r.cssText}).join("\n")},shut=new WeakSet();
hidden.clear();
run(Array.prototype.map.call(a,function(e,i){return [e,b[i]]}),function(x){
var e=x[0],t=x[1],n=e.localName;
if(n==="script"||n==="base"||e.hasAttribute(KEY)||n==="meta"&&/refresh/i.test(e.httpEquiv))return t.remove();
each(Array.prototype.slice.call(t.attributes),function(x){if(/^on|^(loading|autofocus|autoplay)$/i.test(x.name))t.removeAttribute(x.name)});
if(n==="style"){if(e.sheet&&!e.textContent.trim())t.textContent=css(e.sheet)}
else if(n==="input"){if(/^(checkbox|radio)$/.test(e.type))t.toggleAttribute("checked",e.checked);else if(e.type!=="file"&&e.type!=="password")t.setAttribute("value",e.value)}
else if(n==="textarea")t.textContent=e.value;
else if(n==="option")t.toggleAttribute("selected",e.selected);
else if(n==="canvas")try{var p=document.createElement("img"),c=getComputedStyle(e);p.setAttribute("src",e.toDataURL());p.className=e.className;p.style.cssText=t.style.cssText+";width:"+c.width+";max-width:100%;height:auto;display:"+c.display;t.replaceWith(p)}catch(x){}
else if(e.closest("body")){var c=getComputedStyle(e);if(c.display==="none"||c.visibility==="hidden"){if(!shut.has(e.parentElement)&&text(e).trim())hidden.add(e);shut.add(e)}if(c.opacity<.1&&/^(static|relative)$/.test(c.position)&&c.display!=="none"&&e.textContent.trim())t.setAttribute("data-wd-show","")}
},function(){
each(document.adoptedStyleSheets||[],function(s){var x=document.createElement("style");x.textContent=css(s);to.appendChild(x)});
var still=document.createElement("style"),run=document.createElement("script");
still.textContent=${quoted(STILL)};run.textContent=${quoted(COPY)};
to.appendChild(still);to.appendChild(run);
done((document.compatMode==="BackCompat"?"":"<!doctype html>")+to.outerHTML)
})
}
function make(){
// One at a time, so that a page that never rests gets one as well. It ends by itself within a minute or so.
if(!document.body||phone||coming&&Date.now()-since<70000)return;
clearTimeout(timer);timer=0;dirty=missed=fresh=hurry=false;since=Date.now();if(coming)coming.remove();
var f=coming=spare||document.createElement("iframe"),again=!!spare;spare=null;
copy(function(html){
if(coming!==f)return;
var size=paper(),name=JSON.stringify([size[0]-size[3]-size[5],size[1]-size[2]-size[4],size[1]]);f.size=size;
if(!ready){sheet=size;show()}
if(again)return f.contentWindow.postMessage({html:html,name:name},"*");
f.setAttribute(KEY,"");f.setAttribute("sandbox","allow-scripts");f.setAttribute("aria-hidden","true");f.tabIndex=-1;f.inert=true;
f.name=name;f.srcdoc=html;
document.documentElement.appendChild(style);document.documentElement.appendChild(f)
})
}
// White over what goes on between two sheets, such as the colour behind a part. Not where words are left there.
function margins(pages,left){
if(edges)edges.remove();edges=document.createElement("div");edges.setAttribute(KEY,"");
for(var i=0;i<=pages;i++){if(left.indexOf(i)>=0)continue;var y=i*sheet[1]-(i?sheet[4]:0),b=document.createElement("div");b.setAttribute(KEY,"");
b.style.cssText="position:absolute;left:0;width:"+sheet[0]+"px;top:"+y+"px;height:"+((i?sheet[4]:0)+(i<pages?sheet[2]:0))+"px;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact";edges.appendChild(b)}
document.documentElement.appendChild(edges)
}
function show(){
var on=ready&&!behind,h=sheet[1],W=sheet[0]-sheet[3]-sheet[5],H=h-sheet[2]-sheet[4];
style.setAttribute(KEY,"");
style.textContent="iframe["+KEY+"]{all:initial!important;position:fixed!important;left:-20000px!important;top:0!important;width:"+W+"px!important;height:"+H+"px!important;border:0!important;visibility:hidden!important;pointer-events:none!important}div["+KEY+"]{display:none}@media print{iframe["+KEY+"='']{display:none!important}"+(on?"html{display:block!important;position:relative!important;margin:0!important;padding:0!important;border:0!important;width:"+sheet[0]+"px!important;min-width:0!important;max-width:none!important;height:"+pages*h+"px!important;min-height:0!important;max-height:none!important;overflow:hidden!important;transform:none!important;zoom:1!important}html::before,html::after,html>body{display:none!important}iframe["+KEY+"=ready]{display:block!important;position:absolute!important;left:"+sheet[5]+"px!important;top:"+sheet[2]+"px!important;visibility:visible!important;height:"+(pages*h-sheet[2])+"px!important}div["+KEY+"]{display:block!important}":"iframe["+KEY+"]{display:none!important}"+(ready?"html{box-sizing:border-box!important;margin:0!important;padding:"+sheet.slice(2).join("px ")+"px!important}":""))+"}"
}
// While something is missing the page itself is printed, on a sheet more, and the page around says so.
function tell(){show();if(ready)parent.postMessage({type:"wd:pages",pages:behind?Math.min(pages+1,${MOST_PAGES}):pages,sheet:sheet.slice(0,2),whole:!behind},"*")}
addEventListener("message",function(e){
var d=e.data;if(!d||d.type!=="wd:copy")return;
if(d.late){if(!ready||e.source!==ready.contentWindow)return;behind=dirty=true;tell();if(coming)return;if(spare)spare.remove();spare=ready;return make()}
if(!coming||e.source!==coming.contentWindow||!(d.pages>=1&&d.pages<=${MOST_PAGES}))return;
if(ready&&ready!==coming){ready.setAttribute(KEY,"");spare=ready}
ready=coming;coming=null;sheet=ready.size;pages=d.pages;ready.setAttribute(KEY,"ready");
rested=Date.now();behind=missed;margins(pages,d.left);tell();
if(dirty)hurry?make():remake()
});
function reached(){if(!open||!dirty)return;hurry=true;make()}
// A folding phone is one only while it is closed: then it keeps no copy, and makes one when it is opened.
function device(){
var was=phone;phone=onPhone();if(was===undefined||was===phone)return;
if(!phone)return remake();
clearTimeout(timer);timer=0;todo=null;[ready,coming,spare,edges,style].forEach(function(x){if(x)x.remove()});ready=coming=spare=edges=null;dirty=true;behind=false
}
device();addEventListener("resize",device);
// A change is waited for a little, as more may follow. What a script does over and over is copied less and less often: after 0.3 seconds, 0.6, 1.2 and so on, and
// every 10 seconds at last. What is fresh is copied 0.3 seconds later, but not more often than every 3 seconds. What the reader does is copied 0.4 seconds after the last time, and within 3 seconds.
function byReader(){return performance.now()-acted<1000}
function remake(){
if(!open||phone||coming)return;
var now=Date.now(),mine=byReader();
if(mine||now-rested>10000)wait=300;
if(!timer)first=now;
var at=mine?Math.min(now+400,first+3000):Math.min(timer?due:1/0,now+(fresh?Math.min(wait,Math.max(300,rested+3000-now)):wait));
if(timer&&at===due)return;
clearTimeout(timer);due=at;timer=setTimeout(function(){timer=0;if(document.hidden)return;if(!byReader())wait=Math.min(wait*2,10000);make()},Math.max(0,at-now))
}
addEventListener("visibilitychange",function(){if(!document.hidden&&dirty)remake()},true);
function lacks(){missed=fresh=true;if(!behind){behind=true;if(ready)tell()}}
// What was there before, and what is there now, of one part of the page. The copy lacks what is added. One thing in the place of another is none of that, unless
// it is much more or the reader has just asked for it, and an answer can take a while: it is copied soon, and where only the figures change, as in a clock, less and less often.
function changed(e,was,is){
if(was===is)return;
var known=moves.has(e);moves.add(e);
if(!was.trim()?is.trim().length>2:is.length>was.length+300||is&&performance.now()-acted<(known?200:3000))return lacks();
if(!known&&Date.now()-rested>1000)wait=300;
if(!known||was.replace(/\d/g,"")!==is.replace(/\d/g,""))fresh=true
}
function seen(e){var c=getComputedStyle(e);return c.display!=="none"&&c.visibility!=="hidden"}
function look(list){
var parts=new Map(),added=new Set(),swept=new Set();
function part(e,was,is){var p=parts.get(e)||["",""];p[0]+=was;p[1]+=is;parts.set(e,p)}
list.forEach(function(m){each(m.addedNodes,function(n){added.add(n)})});
list.forEach(function(m){
var e=m.target.nodeType===3?m.target.parentElement:m.target;
for(var p=e;p&&!added.has(p);)p=p.parentElement;
if(p||!e)return;
if(m.type==="characterData")part(e,m.oldValue,m.target.data);
else if(m.type==="childList"){each(m.removedNodes,function(n){part(e,text(n),"")});each(m.addedNodes,function(n){part(e,"",text(n))})}
else if(m.attributeName==="open")lacks();
else if(e.localName==="img"&&/^src/.test(m.attributeName)){var now=e.getAttribute(m.attributeName)||"";part(e,!m.oldValue||/^data:/.test(m.oldValue)&&!/^data:/.test(now)?"":picture(m.oldValue),picture(now))}
});
hidden.forEach(function(e){
if(!e.isConnected||!seen(e))return;
hidden.delete(e);part(e.parentElement,"",text(e));
if(swept.has(e.parentElement))return;swept.add(e.parentElement);
each(e.parentElement.children,function(x){if(!hidden.has(x)&&x!==e&&!seen(x)){hidden.add(x);part(e.parentElement,text(x),"")}})
});
parts.forEach(function(p,e){changed(e,p[0],p[1])})
}
// Firefox writes new rules into the text that is already in our style
function ours(n){if(n.nodeType===3)n=n.parentElement;return !!n&&n.nodeType===1&&n.hasAttribute(KEY)}
new MutationObserver(function(list){
list=list.filter(function(m){return !ours(m.target)&&(m.type!=="childList"||Array.prototype.some.call(m.addedNodes,function(n){return !ours(n)})||Array.prototype.some.call(m.removedNodes,function(n){return !ours(n)}))});
if(!list.length)return;
dirty=true;
// Nothing to compare with on a phone and before the first copy, and nothing new once it is known that something is missing
if(!phone&&!missed&&(ready||coming))look(list);
remake()
}).observe(document.documentElement,{subtree:true,childList:true,attributes:true,characterData:true,attributeOldValue:true,characterDataOldValue:true});
function act(e){if(!/^(Control|Meta)$/.test(e.key)&&!(e.type==="keydown"&&(e.ctrlKey||e.metaKey)))acted=performance.now()}
["click","keydown"].forEach(function(k){addEventListener(k,act,true)});
["input","change"].forEach(function(k){addEventListener(k,function(e){act(e);dirty=true;lacks();remake()},true)});
(function(first){${REACHED}})(reached);
// On paper the frame is as high as the copy, so nothing in it is scrolled any more, and that is so before the browser says that it prints: the places are kept while the reader scrolls.
addEventListener("scroll",function(e){var x=e.target===document?document.scrollingElement:e.target;if(!x||phone)return;
if(x.scrollTop||x.scrollLeft)places.set(x,[x.scrollLeft,x.scrollTop]);else if(x!==document.scrollingElement||x.scrollHeight>innerHeight)places.delete(x)},true);
// Afterwards it can take a moment until the frame has its own height again.
addEventListener("beforeprint",function(){
var was=Array.from(places),tries=0;
function back(){was.forEach(function(p){p[0].scrollTo({left:p[1][0],top:p[1][1],behavior:"instant"})});if(was.some(function(p){return p[1][1]&&!p[0].scrollTop})&&tries++<40)setTimeout(back,50)}
addEventListener("afterprint",function(){setTimeout(back)},{once:true})
});
function opened(){if(open)return;open=true;window.requestIdleCallback?requestIdleCallback(make,{timeout:1000}):setTimeout(make)}
// Not the fonts alone: they are not ready before all has loaded
setTimeout(opened,${PATIENCE});
function loaded(){document.fonts.ready.then(opened)}
if(document.readyState==="complete")loaded();else addEventListener("load",loaded);
})()`;
