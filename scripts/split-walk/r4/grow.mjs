// How the time of the watching grows with the rows. Only our own callback is timed, and the page's own time to the next frame beside it.
import {launch,open,doc,gen,engine,sleep} from '../r3/lib.mjs';
const once=(s,a,b)=>{if(s.split(a).length!==2)throw Error('not once: '+a);return s.replace(a,()=>b)};
gen.new={...gen.new,tail:once(once(gen.new.tail,'new MutationObserver(function(list){','new MutationObserver(function(list){var t0=performance.now();try{return watch(list)}finally{window.OUR=(window.OUR||0)+performance.now()-t0;window.CALLS=(window.CALLS||0)+1}}).observe(document.documentElement,{subtree:true,childList:true,attributes:true,characterData:true,attributeOldValue:true,characterDataOldValue:true});function watch(list){'),'remake()\n}).observe(document.documentElement,{subtree:true,childList:true,attributes:true,characterData:true,attributeOldValue:true,characterDataOldValue:true});','remake()\n}')};
const rows=(n,off)=>Array.from({length:n},(_,i)=>`<p${off&&i?' class="off"':''}>Row ${i}, 1,234.00</p>`).join('');
const frame='new Promise(r=>requestAnimationFrame(()=>r()))';
// [the rows at first, the change]
const C={
 'shown all at once':[n=>rows(n,1),`for(const r of [...t.children])r.classList.remove('off')`],
 'shown one by one, each in a frame of its own (60)':[n=>rows(n,1),`for(let i=1;i<=60;i++){t.children[i].classList.remove('off');await ${frame}}`],
 'one for another among all the rows, 60 frames':[n=>rows(n,1),`for(let i=1;i<=60;i++){t.children[i-1].classList.add('off');t.children[i].classList.remove('off');await ${frame}}`],
 'something else moves, all rows hidden, 60 frames':[n=>rows(n,1),`for(let i=1;i<=60;i++){m.style.left=i+'px';await ${frame}}`],
 'sorted, each row put at the end':[n=>rows(n),`for(const r of [...t.children].reverse())t.appendChild(r)`],
 'drawn anew row by row':[n=>rows(n),`t.innerHTML='';for(let i=0;i<N;i++){const r=document.createElement('p');t.appendChild(r);r.textContent='Row '+i}`],
 'every row changes its words':[n=>rows(n),`for(const r of t.children)r.textContent+='!'`],
 'innerHTML += row, in a loop (a fifth of the rows)':[n=>'',`for(let i=0;i<N/5;i++)t.innerHTML+='<p>Row '+i+'</p>'`],
 'one text += row, in a loop':[n=>'.',`for(let i=0;i<N;i++)t.firstChild.data+='Row '+i+' and what it costs. '`],
 'one text written N times':[n=>'.',`for(let i=0;i<N;i++)t.textContent='Row '+i`],
};
const b=await launch();
try{for(const [k,[h,js]] of Object.entries(C)){if(process.argv[2]&&!k.includes(process.argv[2]))continue;const o=[];for(const n of [500,1000,2000]){const r={};for(const v of ['main','new']){const p=await open(b,v,doc(`<style>.off{display:none}</style><i id="m" style="position:relative">x</i><div id="t">${h(n)}</div><script>const N=${n};async function go(){${js}}</script>`)),f=p.doc();
  if(v==='new')await f.waitForSelector('iframe[data-wd-paper=ready]',{state:'attached',timeout:15000});await sleep(1200);
  r[v]=await f.evaluate(async()=>{window.OUR=0;window.CALLS=0;const a=performance.now();await go();await new Promise(r=>requestAnimationFrame(()=>{const m=new MessageChannel();m.port1.onmessage=r;m.port2.postMessage(0)}));return [performance.now()-a,OUR,CALLS]});if(p.errs.length)throw Error(p.errs.join());await p.close()}
  o.push(`${n}: ours ${r.new[1].toFixed(1)} in ${r.new[2]} calls, whole ${Math.round(r.main[0])} -> ${Math.round(r.new[0])}`)}console.log('N',engine,k.padEnd(50),o.join(' | '))}
}finally{await b.close()}process.exit(0)
