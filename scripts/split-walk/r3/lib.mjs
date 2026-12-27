import {createRequire} from 'node:module'; import fs from 'node:fs';
const require=createRequire(process.cwd()+'/apps/web/package.json');
const pw=require('playwright-core'); const {getDocumentProxy}=await import(require.resolve('unpdf').replace(/\.cjs$/,'.mjs')).catch(()=>require('unpdf'));
export const engine=process.env.ENGINE||'chromium',dir='/tmp/wd-round3',O='http://review.test';
export const gen=Object.fromEntries(['main','old','new'].map(v=>[v,JSON.parse(fs.readFileSync(`${dir}/gen-${v}.json`))]));
export const LINE={en:'This copy is incomplete. Please wait a few seconds and print again.',zh:'这份内容还不完整，请等几秒再打印一次。'};
export const paras=(n,s=0)=>Array.from({length:n},(_,i)=>`<p>MARK${String(i+s).padStart(3,'0')}Z This paragraph must survive printing, with every word and its end.</p>`).join('');
export const doc=(body,css='',lang='en')=>`<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><style>body{font:18px/1.5 sans-serif;margin:8px}${css}</style></head><body>${body}</body></html>`;
export const pics=(n,extra='')=>Array.from({length:n},(_,i)=>`<p>PIC${i}</p><img ${extra} width="300" height="220" src="${O}/pic/${i}">`).join('');
const L='Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36';
export const dev={desktop:{viewport:{width:1280,height:800},screen:{width:1920,height:1080},userAgent:L},wintouch:{viewport:{width:1280,height:800},screen:{width:1280,height:800},hasTouch:true,userAgent:L.replace('X11; Linux x86_64','Windows NT 10.0; Win64; x64')},tablet:{viewport:{width:800,height:1280},screen:{width:800,height:1280},hasTouch:true,isMobile:true,userAgent:L.replace('X11; Linux x86_64','Linux; Android 14')},phone:{viewport:{width:390,height:844},screen:{width:390,height:844},hasTouch:true,isMobile:true,userAgent:L.replace('X11; Linux x86_64','Linux; Android 14').replace(' Safari',' Mobile Safari')}};
export const launch=(args=[])=>pw[engine].launch({headless:true,...(engine==='chromium'?{args,channel:'chrome'}:{})});
const BIG=Buffer.alloc(1);
export async function open(b,v,html,{device='desktop',wrap='en',wait='load',picDelay=0,init}={}){
 const g=gen[v],p=await b.newPage(engine==='firefox'?{...dev[device],isMobile:undefined}:dev[device]);p.reqs=[];p.errs=[];p.on('pageerror',e=>p.errs.push(e.message));p.on('request',r=>p.reqs.push(r.url()));if(init)await p.addInitScript(init);
 await p.route('**/*',async r=>{const u=r.request().url();
  if(u.includes('/never'))return;
  if(u.includes('/pic/')){if(picDelay)await new Promise(f=>setTimeout(f,picDelay));return r.fulfill({contentType:'image/svg+xml',body:`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="220"><rect width="300" height="220" fill="orange"/><text x="20" y="100" font-size="25">IMAGE${u.split('/').pop()}Z</text></svg>`}).catch(()=>{});}
  if(u===O+'/doc')return r.fulfill({headers:g.ph,body:html.replace(/<\/body><\/html>$/,()=>g.tail+'</body></html>')});
  if(u.startsWith(O+'/p/'))return r.fulfill({headers:{'content-type':'text/html; charset=utf-8','content-security-policy':g.csp},body:g.wrap[wrap]});
  return r.abort();});
 await p.goto(O+'/p/offer?token=x#y',{waitUntil:wait});p.doc=()=>p.frames().find(f=>f.url()===O+'/doc');return p;}
export async function print(p,name){const pdf=await p.pdf({preferCSSPageSize:true,printBackground:true,format:'A4',...(name?{path:`${dir}/${name}.pdf`}:{})});
 const d=await getDocumentProxy(new Uint8Array(pdf)),t=[];for(let i=1;i<=d.numPages;i++)t.push((await(await d.getPage(i)).getTextContent()).items.map(x=>x.str??'').join(''));
 await d.loadingTask?.destroy?.();const all=t.join('\n').normalize('NFKC'),sq=s=>s.normalize('NFKC').replace(/\s/g,'');
 return {pages:t.length,blank:t.map((x,i)=>x.trim()?0:i+1).filter(Boolean),line:sq(all).includes(sq(LINE.en))||sq(all).includes(sq(LINE.zh)),first:sq(all).startsWith(sq(LINE.en))||sq(all).startsWith(sq(LINE.zh)),marks:new Set(all.match(/MARK\d+Z/g)??[]).size,dup:(all.match(/MARK\d+Z/g)??[]).length,imgs:new Set(all.match(/IMAGE\d+Z/g)??[]).size,all};}
export const show=(name,r,extra={})=>{const {all,...x}=r;console.log(JSON.stringify({name,...x,...extra}));fs.appendFileSync(`${dir}/results.jsonl`,JSON.stringify({name,...x,...extra})+'\n')};
export const sleep=ms=>new Promise(r=>setTimeout(r,ms));
