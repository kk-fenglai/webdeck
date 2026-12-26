// Temporary: the decks of the walk. In each, the slide in the middle does not fit.
const row = (i: number, zh: boolean) => zh
  ? `| HX-${200 + i * 10} | ${["304 不锈钢，适合户外", "碳钢镀锌", "铝合金，表面阳极氧化，可以按客户色号做颜色", "黄铜"][i % 4]} | US$${(1.2 + i * .35).toFixed(2)} | ${(i % 5 + 1) * 500} 件 | ${10 + i}-${15 + i} 天 | ${["现货", "首件确认以后再批量生产", "需要预付 30%", "同上"][i % 4]} |`
  : `| HX-${200 + i * 10} | ${["304 stainless steel, suited to outdoor use", "Zinc-plated carbon steel", "Anodised aluminium, colour matched to the customer's sample on request", "Brass"][i % 4]} | US$${(1.2 + i * .35).toFixed(2)} | ${(i % 5 + 1) * 500} pcs | ${10 + i}-${15 + i} days | ${["In stock", "Mass production starts after the first sample is approved", "30% deposit required", "Same as above"][i % 4]} |`;
export const table = (n: number, zh: boolean) => `${zh ? "| 型号 | 说明 | 单价 | 起订量 | 交期 | 备注 |" : "| Model | Description | Unit price | MOQ | Lead time | Notes |"}\n${"| --- ".repeat(6)}|\n${Array.from({ length: n }, (_, i) => row(i, zh)).join("\n")}`;
const T = (zh: boolean) => (zh ? "三个系列的价格和交期" : "Prices and lead times for the three series");
const lines = (n: number, zh: boolean) => Array.from({ length: n }, (_, i) => (zh ? `第 ${i + 1} 条：交货以前先做一次出厂检验` : `Point ${i + 1}: every order is inspected before it leaves the factory`));
const para = (n: number, zh: boolean) => lines(n, zh).join(zh ? "。" : ". ");
const wide = (_zh: boolean) => `const quote = await fetch("https://api.example.com/v2/quotes?series=HX-200&currency=USD&incoterm=FOB&port=Ningbo&quantity=5000&finish=anodised&expires=2027-01-31");`;
export const code = (n: number) => "```\n" + Array.from({ length: n }, (_, i) => `step_${i + 1}: check(part[${i + 1}])`).join("\n") + "\n```";
/** Every kind of slide that does not fit: its name, its Markdown, and what `unfit` says of it. */
export const LONG: [string, (zh: boolean) => string, "line" | "picture" | "chart"][] = [
  ["table", (zh) => `## ${T(zh)}\n\n${table(12, zh)}`, "line"],
  ["list", (zh) => `## ${T(zh)}\n\n${lines(16, zh).map((l) => `- ${l}`).join("\n")}`, "line"],
  ["text", (zh) => `## ${T(zh)}\n\n${para(zh ? 34 : 40, zh)}`, "line"],
  ["code", (zh) => `## ${T(zh)}\n\n${code(26)}`, "line"],
  ["center", (zh) => `<!-- .class: center -->\n\n## ${T(zh)}\n\n${lines(14, zh).join("\n\n")}`, "line"],
  ["split", (zh) => `<!-- .class: split -->\n\n## ${T(zh)}\n\n### A\n\n${lines(4, zh).map((l) => `- ${l}`).join("\n")}\n\n### B\n\n${lines(14, zh).map((l) => `- ${l}`).join("\n")}`, "line"],
  ["steps", (zh) => `<!-- steps -->\n\n## ${T(zh)}\n\n${lines(16, zh).map((l) => `- ${l}`).join("\n")}`, "line"],
  ["picture", (zh) => `## ${T(zh)}\n\n![](http://pic/900x1200)`, "picture"],
  ["both", (zh) => `<!-- .class: center -->\n\n## ${T(zh)}\n\n\`\`\`\n${wide(zh)}\n\`\`\`\n\n${lines(12, zh).join("\n\n")}`, "line"],
];
export const WIDE = (zh: boolean) => `<!-- .class: center -->\n\n## ${T(zh)}\n\n\`\`\`\n${wide(zh)}\n\`\`\``;
export const FITS = (zh: boolean) => [`## ${T(zh)}\n\n${table(3, zh)}`, `<!-- .class: center -->\n\n## ${T(zh)}\n\n${lines(3, zh).join("\n\n")}`, `<!-- .class: split -->\n\n## ${T(zh)}\n\n### A\n\n- 1\n- 2\n\n### B\n\n- 3`, `## ${T(zh)}\n\n${code(6)}`];
export const deck = (middle: string[], zh: boolean) => [`<!-- .class: cover -->\n\n# ${T(zh)}`, ...middle, `## ${zh ? "谢谢" : "Thank you"}\n\nsales@example.com`].join("\n\n---\n\n");
