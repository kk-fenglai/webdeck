// after the reviewer's chip3: rows a button hides and shows.  chip3.mjs <desktop|narrow|phone>
import {launch,open,sleep,doc,engine,dev} from '../r3/lib.mjs';
dev.narrow={...dev.desktop,viewport:{width:390,height:844}};
const init=`window.K=0;addEventListener('message',e=>{if(e.data&&e.data.type==='wd:copy'&&e.data.pages)K++})`;
const mk=n=>doc(`${['b1','ball','half','other','none'].map(i=>`<button id="${i}">${i}</button>`).join('')}<style>.off{display:none}</style><div id="t">${Array.from({length:n},(_,i)=>`<p data-i="${i}">Product ${i}, price ${i}.00</p>`).join('')}</div><script>
function chip(f){for(const r of t.children)r.classList.toggle('off',!f(+r.dataset.i))}b1.onclick=()=>chip(i=>i%5===1);ball.onclick=()=>chip(()=>true);half.onclick=()=>chip(i=>i%2===0);other.onclick=()=>chip(i=>i%2===1);none.onclick=()=>chip(()=>false)</script>`);
const timed=(f,id)=>f.evaluate(async id=>{const a=performance.now();document.getElementById(id).click();await new Promise(r=>requestAnimationFrame(()=>{const m=new MessageChannel();m.port1.onmessage=r;m.port2.postMessage(0)}));const ms=performance.now()-a;return [ms,[...t.children].filter(x=>getComputedStyle(x).display!=='none').length]},id);
const STEPS=[['b1','keep 1 in 5',.2],['ball','then all',1],['half','hide half',.5],['other','half for half',.5],['none','hide all',0],['ball','all from none',1]];
const [device]=process.argv.slice(2),b=await launch(),mid=a=>[...a].sort((x,y)=>x-y)[a.length>>1];
try{for(const [n,rate] of [[1000,1],[3000,1],...(engine==='chromium'?[[500,4]]:[])]){const R={};
 for(let run=0;run<5;run++)for(const v of ['main','old','new']){const p=await open(b,v,mk(n),{device,init}),f=p.doc(),c=engine==='chromium'?await p.context().newCDPSession(p):null;let k=0;
  const ready=async()=>{k++;if(v==='main'||device==='phone')await sleep(80);else await f.waitForFunction(k=>K>=k,k,{timeout:30000,polling:50})};
  const slow=r=>c?.send('Emulation.setCPUThrottlingRate',{rate:r});await ready();
  for(const [id,what,left] of STEPS){await slow(rate);const [ms,shown]=await timed(f,id);await slow(1);if(shown!==n*left)throw Error(`${what}: ${shown} rows shown`);((R[what]??={})[v]??=[]).push(ms);await ready()}
  if(p.errs.length)throw Error(p.errs.join());await p.close()}
 for(const [what,r] of Object.entries(R))console.log('N',engine,device,`${n} rows ${rate}x`,what.padEnd(14),['main','old','new'].map(v=>`${v} ${Math.round(mid(r[v]))} (${Math.round(Math.min(...r[v]))}-${Math.round(Math.max(...r[v]))})`).join(' | '),mid(r.new)>2*mid(r.main)+20?(process.exitCode=1,'✗'):'')}
}finally{await b.close()}process.exit()
