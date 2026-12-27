import {launch,open,print,sleep,doc,paras} from '../r3/lib.mjs';
// name: [page, seconds to wait before the change, js that makes it (null: by itself), old words, new words]
const S=paras(12),para='Our studio opened in 2009 and has built more than two hundred kitchens since. Each is drawn by hand, made in our own workshop and fitted by the two people who drew it, so nobody has to explain anything twice.';
const ck=`<b id="c">12:00:00</b><script>setInterval(()=>c.textContent=new Date().toTimeString().slice(0,8),1000)</script>`;
const C={
 'loading -> price, 1.5 s after load':[`<p id="x">Loading price...</p>${S}<script>addEventListener('load',()=>setTimeout(()=>{x.textContent='Total 4,850 euro';window.at=performance.now()},1500))</script>`,0,null,'Loading','4,850'],
 'loading -> paragraph, 3 s after load':[`<div id="x">Loading...</div>${S}<script>addEventListener('load',()=>setTimeout(()=>{x.innerHTML='<p>${para}</p>';window.at=performance.now()},3000))</script>`,0,null,'Loading','workshop'],
 'spinner hidden, text shown, 3 s':[`<p id="sp">Loading...</p><div id="x" style="display:none">${para}</div>${S}<script>addEventListener('load',()=>setTimeout(()=>{sp.style.display='none';x.style.display='block';window.at=performance.now()},3000))</script>`,0,null,'Loading','workshop'],
 'loading -> price, 9 s, a clock':[`${ck}<p id="x">Loading price...</p>${S}<script>addEventListener('load',()=>setTimeout(()=>{x.textContent='Total 4,850 euro';window.at=performance.now()},9000))</script>`,0,null,'Loading','4,850'],
 'button: result at once':[`<button id="g">go</button><p id="x">Monthly 9 euro</p>${S}<script>g.onclick=()=>{x.textContent='Yearly 90 euro';window.at=performance.now()}</script>`,3,'g','Monthly','Yearly'],
 'button: working, result 1.5 s later':[`<button id="g">go</button><p id="x">No result yet</p>${S}<script>g.onclick=()=>{x.textContent='Working...';setTimeout(()=>{x.textContent='You pay 1,240 euro';window.at=performance.now()},1500)}</script>`,3,'g','(No result|Working)','1,240'],
 'button: result 1.5 s later, second press':[`<button id="g">go</button><p id="x">No result yet</p>${S}<script>let k=0;g.onclick=()=>setTimeout(()=>{k++;x.textContent=k<2?'You pay 1,240 euro':'You pay 2,480 euro';window.at=k<2?undefined:performance.now()},1500)</script>`,3,'g2','1,240','2,480'],
 'filter list, button, rows hidden':[`<button id="g">go</button><ul id="x">${Array.from({length:12},(_,i)=>`<li>${i%2?'Oslo':'Rome'} hotel ${i}</li>`).join('')}</ul>${S}<script>g.onclick=()=>{for(const l of x.children)l.style.display=l.textContent.includes('Oslo')?'':'none';window.at=performance.now()}</script>`,3,'g','Rome',null],
 'filter list, button, list redrawn':[`<button id="g">go</button><ul id="x"><li>Rome hotel</li></ul>${S}<script>g.onclick=()=>{x.innerHTML='<li>Oslo hotel</li>';window.at=performance.now()}</script>`,3,'g','Rome','Oslo'],
};
C['worst: words change, 0.5 s later the price']=[`<i id="z">one thing</i><p id="x">Loading price...</p>${S}<script>addEventListener('load',()=>setTimeout(()=>{z.textContent='another';setTimeout(()=>{x.textContent='Total 4,850 euro';window.at=performance.now()},700)},5000))</script>`,0,null,'Loading','4,850'];
C['worst: carousel 3 s and price at 9.6 s']=[`<i id="z">one thing</i><p id="x">Loading price...</p>${S}<script>let q=0;setInterval(()=>z.textContent=['one thing','another','a third'][++q%3],3000);addEventListener('load',()=>setTimeout(()=>{x.textContent='Total 4,850 euro';window.at=performance.now()},9600))</script>`,0,null,'Loading','4,850'];
const cnt=`<h2 id="x">0</h2>${S}<script>addEventListener('load',()=>setTimeout(()=>{const s=performance.now();(function f(){const p=Math.min(1,(performance.now()-s)/2000);x.textContent=Math.floor(48250*p);if(p<1)requestAnimationFrame(f);else window.at=performance.now()})()},START))</script>`;
C['count-up from load']=[cnt.replace('START','0'),0,null,'\\d','48250'];C['count-up at 9 s, a clock']=[ck+cnt.replace('START','9000'),0,null,'\\d','48250'];C['count-up at 14 s, a clock']=[ck+cnt.replace('START','14000'),0,null,'\\d','48250'];
const want=process.argv[2];const b=await launch();
try{const out=await Promise.all(Object.entries(C).map(async([k,[h,wait,id,old,nw]])=>{const p=await open(b,want,doc(h));const f=p.doc();if(id){await sleep(wait*1000);await f.locator('#g').click();if(id==='g2'){await sleep(4000);await f.locator('#g').click()}}
 const re=new RegExp(old);let lo=null,hi=null,lineSeen=0,pr='',n=0;const end=Date.now()+23000;
 while(Date.now()<end){const line=want==='main'?false:await p.evaluate(()=>![...document.head.querySelectorAll('style')].some(s=>/^@page.*#wd-unfinished\{display:none\}/.test(s.textContent)));
  const since=await f.evaluate(()=>window.at===undefined?null:performance.now()-at);if(since===null){await sleep(40);continue}if(since>5500)break;
  let t='';if(want!=='main'){const el=await f.$('iframe[data-wd-paper=ready]');t=el?await(await el.contentFrame())?.evaluate(()=>{const e=document.getElementById('x'),s=document.getElementById('sp');return e.innerText+(s?s.innerText:'')}).catch(()=>null):null}
  if(line)lineSeen++;const has=nw?t?.includes(nw):!re.test(t||'');if(!line&&t&&!has){lo??=since;hi=since;}
  if(want==='main'&&!pr){const r=await print(p);pr=`printed: new words ${nw?r.all.includes(nw):!re.test(r.all)}, marks ${r.marks}/12`}
  await sleep(40)}
 await p.close();return `N ${want.padEnd(4)} ${k.padEnd(42)} silent ${hi===null?'never':Math.round(lo)+'..'+Math.round(hi)+' ms'} | line seen ${lineSeen>0} | ${pr}`}));console.log(out.join('\n'))}finally{await b.close()}process.exit(0)
