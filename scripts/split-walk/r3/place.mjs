import {launch,open,print,sleep,doc,paras,pics,dir} from './lib.mjs';
const h=doc(`${pics(3)}${paras(60)}<div id="end">End</div>`);const b=await launch();
try{await Promise.all(['desktop','tablet','phone'].flatMap(d=>['main','old','new'].map(async v=>{const p=await open(b,v,h,{device:d});await sleep(1300);const f=p.doc(),y=()=>f.evaluate(()=>Math.round(scrollY));const o=[];
 await f.evaluate(()=>scrollTo(0,2000));await sleep(300);o.push('before',await y());await print(p);o.push('| pdf',await y());await sleep(1500);o.push('later',await y());
 await f.evaluate(()=>scrollTo(0,2000));await sleep(300);await p.emulateMedia({media:'print'});await sleep(200);o.push('| media print',await y());await p.emulateMedia({media:'screen'});await sleep(500);o.push('back',await y());
 console.log(d,v,o.join(' '));await p.close()})));
}finally{await b.close()}process.exit(0)
