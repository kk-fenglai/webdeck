import fs from 'node:fs';import {launch,open,sleep,doc,paras,dir} from './lib.mjs';
const Q=['Short words.','Words of a second client that are a good deal longer than the first.','Middle length of words, third client.','A fourth client says the most of them all, and goes on and on for quite some time.'];
const clock=`<b id="c">12:00:00</b><script>setInterval(()=>c.textContent=new Date().toTimeString().slice(0,8),1000)</script>`;
const count=`<b id="dd">02</b>:<b id="hh">03</b>:<b id="mm">04</b>:<b id="ss">05</b><script>var S=59;setInterval(()=>{S--;ss.textContent=String((S+600)%60).padStart(2,'0');mm.textContent='04';hh.textContent='03';dd.textContent='02'},1000)</script>`;
const cls=ms=>`<style>.s{display:none}.s.on{display:block}</style><section>${Q.map((q,i)=>`<div class="s${i?'':' on'}">${q}</div>`).join('')}</section><script>(()=>{let n=0,s=document.querySelectorAll('.s');setInterval(()=>{n++;s.forEach((x,i)=>x.classList.toggle('on',i===n%4))},${ms})})()</script>`;
const inner=ms=>`<div id="k">${Q[0]}</div><script>(()=>{let n=0,q=${JSON.stringify(Q)};setInterval(()=>{n++;k.innerHTML='<blockquote>'+q[n%4]+'</blockquote>'},${ms})})()</script>`;
const track=`<div style="overflow:hidden"><div id="tr" style="display:flex;transition:transform .5s">${Q.map(q=>`<div style="flex:0 0 100%">${q}</div>`).join('')}</div></div><script>(()=>{let n=0;setInterval(()=>{n++;tr.style.transform='translateX(-'+n%4*100+'%)'},4000)})()</script>`;
const cases={still:'',clock,count,'class 3s':cls(3000),'class 5s':cls(5000),'inner 4s':inner(4000),'inner 6s':inner(6000),'track 4s':track,'clock+class 3s':clock+cls(3000),'clock+class 5s':clock+cls(5000),'count+inner 4s':count+inner(4000),'clock+track 4s':clock+track};
const b=await launch(),out={};
try{await Promise.all(Object.entries(cases).map(async([k,h])=>{const p=await open(b,process.argv[2],doc(h+paras(40)));
 await p.evaluate(()=>{window.S=[];const t0=performance.now();setInterval(()=>S.push([Math.round(performance.now()-t0),[...document.head.querySelectorAll('style')].some(s=>/^@page.*#wd-unfinished\{display:none\}/.test(s.textContent))?0:1]),100)});
 await sleep(31000);const s=await p.evaluate(()=>S);out[k]=s;
 const w=[[0,2],[2,5],[5,10],[10,15],[15,20],[20,30]].map(([a,z])=>{const x=s.filter(y=>y[0]>=a*1e3&&y[0]<z*1e3);return `${a}-${z}s:${Math.round(100*x.filter(y=>y[1]).length/x.length)}%`});
 const last=s.filter(y=>y[1]).at(-1)?.[0];const late=s.filter(y=>y[0]>=5e3&&y[1]).length;if(process.argv[2]==='new'&&late){process.exitCode=1;console.log('✗ the line after 5 s')}console.log('N',process.argv[2],k.padEnd(16),w.join(' '),'last line at',last);await p.close()}))}finally{await b.close();fs.writeFileSync(dir+'/sample.json',JSON.stringify(out))}process.exit()
