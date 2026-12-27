import {launch,open,print,sleep,doc,paras} from './lib.mjs';
const clock=`<b id="c">12:00:00</b><script>setInterval(()=>c.textContent=new Date().toTimeString().slice(0,8),1000)</script>`;
const stat=`<h2 id="n" data-to="48250">0</h2><p>customers served</p><script>new IntersectionObserver((es,o)=>es.forEach(e=>{if(!e.isIntersecting)return;o.disconnect();const s=performance.now();(function f(t){const p=Math.min(1,Math.max(0,(t-s)/2000));n.textContent=Math.floor(48250*p).toLocaleString('en-US');if(p<1)requestAnimationFrame(f);else window.ended=performance.now()})(s)})).observe(n)</script>`;
const C={'count-up on load':[stat+paras(30),0],'count-up on load, clock':[clock+stat+paras(30),0],'count-up at scroll 9 s':[paras(30)+stat,9000],'count-up at scroll 9 s, clock':[clock+paras(30)+stat,9000],'count-up at scroll 20 s, clock':[clock+paras(30)+stat,20000]};
const b=await launch();
try{await Promise.all(Object.entries(C).map(async([k,[h,at]])=>{const p=await open(b,process.argv[2],doc(h)),s=Date.now(),d=p.doc();if(at){await sleep(at);await d.evaluate(()=>n.scrollIntoView())}
 const log=[];let shot;while(Date.now()<s+at+15000){const line=await p.evaluate(()=>![...document.head.querySelectorAll('style')].some(s=>/^@page.*#wd-unfinished\{display:none\}/.test(s.textContent)));
  const st=await d.evaluate(()=>({now:n.textContent,since:window.ended?performance.now()-ended:null}));const el=await d.$('iframe[data-wd-paper=ready]');let paper=null;if(el)try{paper=await (await el.contentFrame()).evaluate(()=>document.getElementById('n')?.textContent)}catch{}
  if(st.since!==null){log.push([Math.round(st.since),line,paper]);if(!line&&paper!==st.now&&paper!==null&&!shot){const r=await print(p,'stat-'+k.replace(/\W+/g,'-'));shot={screen:st.now,paper:r.all.match(/([\d,]+)\s*customers/)?.[1],line:r.line}}}
  await sleep(80)}
 const bad=log.filter(x=>!x[1]&&x[2]!=='48,250'&&x[2]!==null);console.log('N',process.argv[2],k,'| wrong without the line, ms after the end:',bad.length?`${bad[0][0]}..${bad.at(-1)[0]} (${bad[0][2]})`:'never','| printed:',JSON.stringify(shot));await p.close()}))}finally{await b.close()}process.exit(0)
