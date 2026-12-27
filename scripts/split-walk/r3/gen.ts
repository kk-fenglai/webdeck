import * as f from "./apps/web/lib/pages/frame.ts"; import { pagePrivacyNote } from "./apps/web/lib/privacy-note.ts"; import fs from "node:fs";
const O="http://review.test";
const cut=f.pageDocument("<!doctype html><html><body>@@BODY@@</body></html>",()=>null,{badges:false});
const mk=(lang:string,note:boolean)=>f.frameWrapper({title:"Review",lang,src:O+"/doc",answersUrl:"/a",...(note?{note:pagePrivacyNote({lang,email:false} as any)}:{})} as any);
fs.writeFileSync(`/tmp/wd-round3/gen-${process.argv[2]}.json`,JSON.stringify({tail:cut.split("@@BODY@@")[1].replace("</body></html>",""),wrap:{en:mk("en",true),zh:mk("zh-CN",true),bare:mk("en",false)},ph:f.pageHeaders(O),csp:f.wrapperCsp(O)}));
