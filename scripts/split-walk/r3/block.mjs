import {launch,open,sleep,doc,engine} from './lib.mjs';
const init=`window.L=[];try{new PerformanceObserver(l=>l.getEntries().forEach(e=>L.push(Math.round(e.duration)))).observe({type:'longtask',buffered:true})}catch(e){}`;
const data=`const D=Array.from({length:N},(_,i)=>['Customer number '+i,'City '+i%50,'1,234.00']);function draw(q){t.innerHTML='';D.filter(d=>d.join(' ').includes(q)).forEach(d=>{const r=document.createElement('tr');r.innerHTML='<td>'+d.join('</td><td>')+'</td>';t.appendChild(r)})}`;
const h=n=>doc(`<input id="q" oninput="draw(this.value)"><table><tbody id="t"></tbody></table><script>const N=${n};${data};addEventListener('DOMContentLoaded',()=>draw(''))</script>`);
const c0=engine==='chromium';const b=await launch();try{
for(const [device,rate,n] of [['desktop',1,1000],['desktop',4,300],['desktop',4,1000],['phone',4,300],['phone',4,1000],['desktop',1,3000]])if(c0||rate===1)for(const v of ['main','old','new']){
 const p=await open(b,v,h(n),{device,init});const c=engine==='chromium'?await p.context().newCDPSession(p):null;await sleep(900);const load=await p.doc().evaluate(()=>Math.max(0,...L));await c?.send('Emulation.setCPUThrottlingRate',{rate});
 const ms=[];for(const q of ['1','2','3','4','5']){ms.push(await p.doc().evaluate(async v=>{q.value=v==='1'?'C':'Cu';const a=performance.now();q.dispatchEvent(new InputEvent('input',{bubbles:true}));await new Promise(r=>requestAnimationFrame(()=>{const m=new MessageChannel();m.port1.onmessage=r;m.port2.postMessage(0)}));return Math.round(performance.now()-a)},q));await sleep(60)}
 console.log(`${device} ${rate}x ${n} rows`.padEnd(24),v.padEnd(7),'longest task at load (not slowed)',load,'| key to next frame ms',ms.join(' '));await p.close()}
}finally{await b.close()}process.exit(0)
