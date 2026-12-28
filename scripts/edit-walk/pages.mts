import type { Lang } from "./common.mts";
const zh = {
  title: "第三季度销售汇报", lead: "本季度新客户比上季度多，回款也更快。", items: ["华东区新签 12 家", "展会带来 40 条线索", "老客户续约九成"], th: ["地区", "金额"], td: ["华东", "320 万元", "华南", "180 万元"],
  tabs: ["本季度", "下季度"], panels: ["本季度重点是回款。", "下季度重点是新品。"], link: "看展会网站", quote: "客户说：交货快。", small: "数据截至九月三十日",
};
const en: typeof zh = {
  title: "Third quarter sales report", lead: "More new customers than last quarter, and faster payment.", items: ["12 new customers in the east", "40 leads from the trade fair", "Nine in ten renewed"], th: ["Region", "Amount"], td: ["East", "3.2 million", "South", "1.8 million"],
  tabs: ["This quarter", "Next quarter"], panels: ["This quarter is about payment.", "Next quarter is about new products."], link: "Visit the fair's site", quote: "Customers say: quick delivery.", small: "As of 30 September",
};
export const words = { zh, en };

/** A report as the AI writes one: tabs, a table, a link that leaves, and a figure its script draws. */
export const report = (lang: Lang) => { const w = words[lang]; return `<!doctype html>
<html lang="${lang === "zh" ? "zh-CN" : "en"}"><head><meta charset="utf-8"><title>${w.title}</title><style>
body{margin:0;font:18px/1.7 system-ui,"Noto Sans CJK SC",sans-serif;color:#1f2933;background:#fbfaf7}main{max-width:860px;margin:0 auto;padding:36px 32px 160px}h1{font-size:38px;line-height:1.25;margin:0 0 8px}
table{border-collapse:collapse;width:100%;margin:12px 0}td,th{border-bottom:1px solid #d9d4c7;padding:8px;text-align:left}.tabs button{font:inherit;padding:6px 18px;border:1px solid #1f2933;background:none;margin-right:8px;cursor:pointer}.tabs button.on{background:#1f2933;color:#fff}.fig{font-size:30px;font-weight:700}
</style></head><body><main>
<h1>${w.title}</h1>
<p id="lead">${w.lead}</p>
<ul>${w.items.map((i) => `\n  <li>${i}</li>`).join("")}
</ul>
<table><thead><tr>${w.th.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody><tr><td>${w.td[0]}</td><td>${w.td[1]}</td></tr><tr><td>${w.td[2]}</td><td>${w.td[3]}</td></tr></tbody></table>
<div class="tabs"><button class="on">${w.tabs[0]}</button><button>${w.tabs[1]}</button></div>
<p class="panel">${w.panels[0]}</p><p class="panel" hidden>${w.panels[1]}</p>
<p><a href="https://fair.example/">${w.link}</a></p>
<blockquote>${w.quote}</blockquote>
<div class="fig" id="fig"></div>
<small>${w.small}</small>
<p><input id="ask" size="30"></p>
</main><script>
document.getElementById("fig").textContent="1,240";
var b=[].slice.call(document.querySelectorAll(".tabs button")),p=[].slice.call(document.querySelectorAll(".panel"));
b.forEach(function(x,i){x.onclick=function(){b.forEach(function(y){y.classList.toggle("on",x===y)});p.forEach(function(q,j){q.hidden=i!==j})}});
</script></body></html>`; };

/** A finished page as people paste it: old tags, unclosed ones, no table body. */
export const pasted = (lang: Lang) => { const w = words[lang]; return `<HTML><HEAD><TITLE>${w.title}</TITLE></HEAD><BODY bgcolor=white>
<CENTER><FONT size=6>${w.title}</FONT></CENTER>
<TABLE border=1 cellpadding=8><TR><TD>${w.td[0]}<TD>${w.td[1]}<TR><TD>${w.td[2]}<TD>${w.td[3]}</TABLE>
<P>${w.lead}
<P>${w.quote}<BR>${w.small}
</BODY></HTML>`; };

/** A page that puts the caret into a field of its own again and again. */
export const busy = (lang: Lang) => { const w = words[lang]; return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${w.title}</title></head><body style="font:18px/1.7 sans-serif;padding:60px"><h1>${w.title}</h1><p>${w.lead}</p><input id="q" placeholder="…"><script>setInterval(function(){var q=document.getElementById("q");q.blur();q.focus();window.focus()},400)</script></body></html>`; };
