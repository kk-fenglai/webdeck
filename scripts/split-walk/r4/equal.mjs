// The same random changes, judged by ccd856b and now: what counts as gone and come for each part, and what is known to be hidden, has to be the same.
import {launch,open,doc,gen,engine,sleep} from '../r3/lib.mjs';
const once=(s,a,b)=>{if(s.split(a).length!==2)throw Error('not once: '+a);return s.replace(a,()=>b)};
const watched=t=>once(once(once(once(t,'function changed(e,was,is){','function changed(e,was,is){LOG.push([e.id,was,is]);'),'function make(){','function make(){if(window.FROZEN)return;'),'if(!phone&&!missed&&(ready||coming))look(list);','if(!phone&&(ready||coming))look(list);'),'parts.forEach(function(p,e){changed(e,p[0],p[1])})','LOG.push(Array.from(hidden,function(x){return x.id}).sort().join());parts.forEach(function(p,e){changed(e,p[0],p[1])})');
for(const v of ['old','new'])gen[v]={...gen[v],tail:watched(gen[v].tail)};
gen.one={...gen.new,tail:once(gen.new.tail,'hidden.add(x);part(e.parentElement,text(x),"")','hidden.add(x);if(!parts.get(e.parentElement)[0])part(e.parentElement,text(x),"")')};
const html=doc(`<style>.off{display:none}.pale{visibility:hidden}</style><div id="top"></div><script>let s=7;const R=n=>(s=(s*48271)%2147483647)%n;let c=0;
function leaf(d){const e=document.createElement(['p','div','span'][R(3)]);e.id='n'+c++;if(d&&R(3)===0)for(let i=0;i<2+R(6);i++)e.append(leaf(d-1));else e.textContent='part '+e.id+' '.repeat(R(3))+'words '.repeat(R(9));if(R(4)===0)e.classList.add('off');return e}
for(let i=0;i<6;i++){const d=document.createElement('section');d.id='s'+i;for(let k=0;k<8;k++)d.append(leaf(2));top_().append(d)}function top_(){return document.getElementById('top')}
function step(){const all=[...top_().querySelectorAll('*')],k=1+R(30);for(let i=0;i<k;i++){const e=all[R(all.length)];if(!e.isConnected)continue;const w=R(12);if(w<7)e.classList.toggle('off');else if(w===7)e.classList.toggle('pale');else if(w===8)e.parentElement.classList.toggle('off');else if(w===9){if(all.length<900)e.parentElement.append(leaf(1))}else if(w===10){if(e.id[0]!=='s')e.remove()}else if(e.firstChild&&e.firstChild.nodeType===3)e.firstChild.data='other '+c++}
 if(R(5)===0){const p=all[R(all.length)];for(const x of p.children)x.classList.toggle('off')}}
async function many(n){for(let i=0;i<n;i++){step();await new Promise(r=>{const m=new MessageChannel();m.port1.onmessage=r;m.port2.postMessage(0)})}}</script>`);
const b=await launch(),out={};
try{for(const v of ['old','new','one']){const p=await open(b,v,html,{init:'window.LOG=[]'}),f=p.doc();await f.waitForSelector('iframe[data-wd-paper=ready]',{state:'attached',timeout:15000});await sleep(500);
 out[v]=await f.evaluate(async()=>{FROZEN=true;LOG.length=0;await many(3000);return LOG});if(p.errs.length)throw Error(p.errs.join());await p.close()}}finally{await b.close()}
const L=out.old,parts=L.filter(Array.isArray),both=parts.filter(x=>x[1].trim()&&x[2].trim()).length;let ok=true;const says=(o,w)=>{if(!o)ok=false;console.log(o?'N':'✗',engine,w)};
says(L.length-parts.length>2900,`${L.length-parts.length} batches, ${parts.length} parts judged, ${both} of them with something gone and something come`);
says(both>1000&&JSON.stringify(L)===JSON.stringify(out.new),'now the same as ccd856b, to the letter');says(JSON.stringify(L)!==JSON.stringify(out.one),'and counting only one hidden part is noticed');process.exit(ok?0:1)
