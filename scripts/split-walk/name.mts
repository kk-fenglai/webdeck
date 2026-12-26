// Temporary: whom the notice "too wide" names, before and now.
import { before, build, launch, show } from "./lib.mts";
import { data } from "./decks.mts";
import { PIC, table, two } from "./shots-table.mts";
const LONG = "https://www.example.com/catalogue_2027/anodised_aluminium_HX250/specification_sheet_final_version_for_export_to_europe.pdf", T = table(["型号 | 单价 | 资料", "HX-200 | US$1.20 | 见附件", `HX-250 | US$1.68 | ${LONG}`, "HX-300 | US$2.10 | 见附件"]), C = "<!-- .class: center -->\n\n";
const HEAD = table([`型号 | ${"SPECIFICATION_".repeat(9)}`, "HX-200 | 见附件", "HX-250 | 见附件"]);
const S: Record<string, string> = { "普通页，第 3 行有长网址": `## 报价\n\n${T}`, "居中页，同一张表": `${C}## 报价\n\n${T}`, "两栏，右边是这张表": two("报价", "产品", PIC, "价格", T), "两栏，左边是这张表": two("报价", "价格", T, "产品", "- 出厂前全检"), "表头太长": `## 报价\n\n${HEAD}`, "不在表格里的长网址": `## 资料\n\n下载：\n\n${LONG}${LONG}` };
const b = await launch(), html = build(Object.values(S).join("\n\n---\n\n"), process.argv[2] ?? "light", "zh-CN", data), got: any[] = [];
for (const h of [before(html), html]) { const p = await b.newPage({ viewport: { width: 1280, height: 720 } }); await show(p, h, "?mode=present"); got.push(await p.evaluate(() => (window as any).webdeck.unfit())); await p.close(); }
Object.keys(S).forEach((n, i) => { const say = (u: any) => { const x = u.find((v: any) => v.slide === i + 1); return x ? `太宽「${x.wide ?? "-"}」 放不下「${x.below?.text ?? x.below?.what ?? "-"}」` : "没有提醒"; }; console.log(`N ${n}\n    前：${say(got[0])}\n    后：${say(got[1])}`); });
await b.close();
