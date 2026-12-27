import {launch,open,sleep,doc,paras} from './lib.mjs';
const Q=['Short words.','Words of a second client that are a good deal longer than the first.','Middle length of words, third client.','A fourth client says the most of them all, and goes on and on for quite some time.'];
const clock=`<b id="c">12:00:00</b><script>setInterval(()=>c.textContent=new Date().toTimeString().slice(0,8),1000)</script>`;
const cls=`<style>.s{display:none}.s.on{display:block}</style><section>${Q.map((q,i)=>`<div class="s${i?'':' on'}">${q}</div>`).join('')}</section><script>(()=>{let n=0,s=document.querySelectorAll('.s');setInterval(()=>{n++;s.forEach((x,i)=>x.classList.toggle('on',i===n%4))},5000)})()</script>`;
const inner=`<div id="k">${Q[0]}</div><script>(()=>{let n=0,q=${JSON.stringify(Q)};setInterval(()=>{n++;k.innerHTML='<blockquote>'+q[n%4]+'</blockquote>'},4000)})()</script>`;
const pages={'clock+class5':clock+cls,'clock+inner4':clock+inner};
const line=p=>p.evaluate(()=>![...document.head.querySelectorAll('style')].some(s=>/^@page.*#wd-unfinished\{display:none\}/.test(s.textContent)));
const jobs=[];for(const k in pages)for(const g of ['none','ctrl, page never clicked','ctrl after click','mouse to menu'])for(const t of [5300,6200,7400,8600,10300,11500,12600,13400])jobs.push([k,g,t]);
const R={};const b=await launch();
try{await Promise.all(Array.from({length:22},async()=>{for(let j;j=jobs.shift();){const [k,g,t]=j,p=await open(b,process.argv[2],doc(pages[k]+paras(40))),s=Date.now();
 if(g.includes('click')&&g.includes('after'))await p.doc().locator('p').first().click();else if(g.startsWith('mouse'))await p.mouse.move(400,400);
 await sleep(s+t-Date.now());const before=await line(p);
 if(g.startsWith('ctrl'))await p.keyboard.down('Control');else if(g.startsWith('mouse'))await p.doc().evaluate(()=>document.documentElement.dispatchEvent(new MouseEvent('mouseleave')));
 const r=[before];await sleep(120);r.push(await line(p));await sleep(180);r.push(await line(p));await sleep(700);r.push(await line(p));
 (R[k+' | '+g]??=[]).push(r);await p.close()}}))}finally{await b.close()}
for(const k of Object.keys(R).sort())console.log('N',process.argv[2],k.padEnd(44),'line at: before, +120, +300, +1000 ms =',[0,1,2,3].map(i=>R[k].filter(r=>r[i]).length+'/'+R[k].length).join('  '));process.exit(0)
