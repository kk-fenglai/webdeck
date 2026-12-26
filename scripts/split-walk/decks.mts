// Temporary: slides in two columns with something long that cannot break, beside a picture or a chart, and some that go on on a second sheet.
import type { DeckData } from "../../packages/deck/src/index.ts";
export const split = (a: string, b: string, t = "Where to find it", [x, y] = ["The product", "The files"]) => `<!-- .class: split -->\n\n## ${t}\n\n### ${x}\n\n${a}\n\n### ${y}\n\n${b}`;
const svg = (w: number, h: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" font-family="sans-serif" font-size="60"><rect width="${w}" height="${h}" fill="#7fb3d5"/><rect x="10" y="10" width="${w - 20}" height="${h - 20}" fill="none" stroke="#1b4f72" stroke-width="20"/><text x="60" y="${h / 2 + 20}">LEFT</text><text x="${w - 240}" y="${h / 2 + 20}">RIGHT</text></svg>`;
export const PIC = `<img src="data:image/svg+xml,${encodeURIComponent(svg(1200, 480))}">`, CHART = "{{chart:bar}}";
const values = Object.fromEntries([1, 2, 3, 4].map((i) => [`v${i}`, { key: `v${i}`, label: "x", value: i * 900, source: null, edited: null }]));
export const data = { values, charts: { bar: { key: "bar", type: "bar", title: "Orders", categories: ["Q1", "Q2", "Q3", "Q4"], series: [{ name: "2026", valueKeys: ["v1", "v2", "v3", "v4"] }] } } } as unknown as DeckData;
(data.charts as any).tab = { ...(data.charts as any).bar, key: "tab", type: "table", title: "Orders as a table" };
for (const type of ["bar", "line"]) (data.charts as any)[`${type}4`] = { key: `${type}4`, type, title: "Orders by region", categories: ["2026", "2027"], series: ["North", "South", "East", "West"].map((name, i) => ({ name, valueKeys: [`v${i + 1}`, `v${4 - i}`] })) };
export const url = (i: number | string = "") => `https://www.example.com/catalogue_2027/anodised_aluminium_HX${i || 200}/specification_sheet_final_version_for_export.pdf`;
export const line = (i: number) => `const q${i} = await fetch('https://api.example.com/v2/quotes?series=HX-${200 + i}&currency=USD&incoterm=FOB&port=Ningbo&quantity=${i}000&expires=2027'); // batch ${i}`;
export const fence = (l: string[]) => "```\n" + l.join("\n") + "\n```", many = (n: number, f: (i: number) => string, from = 10) => Array.from({ length: n }, (_, i) => f(i + from));
export const mail = (i: number | string = "") => `orders_department${i}_for_anodised_aluminium_in_cartons@example.com`, model = (i: number | string = "") => `HX_200_ANODISED_ALUMINIUM_IN_EXPORT_CARTONS_OF_FIFTY_PIECES${i}`;
export const point = (i: number) => `- Point ${i}: every order is inspected before it leaves the factory`;
export const KINDS: [string, string][] = [["code", fence([line(1)])], ["address", url()], ["mail", `- ${mail()}`], ["model", `Use \`${model()}\` or ${model()}`]];
/** The picture and the chart alone, which say how wide each has to be and how wide the columns are. */
export const ALONE = [split(PIC, "- one"), split(CHART, "- one"), split("- one", PIC)];
type Slide = { name: string; md: string; alone?: 0 | 1 | 2; table?: true; tokens: { left: string[]; right: string[] } };
export const SHORT: Slide[] = KINDS.flatMap(([kind, what]) => ([[PIC, "picture"], [CHART, "chart"]] as const).flatMap(([m, media], alone) => [
  { name: `${kind} under a ${media}`, md: split(`${m}\n\n${what}`, "- one"), alone, tokens: { left: [kind], right: [] } },
  { name: `${kind} beside a ${media}`, md: split(m, what), alone, tokens: { left: [], right: [kind] } },
])) as Slide[];
const U = (n: number, f = 10) => many(n, (i) => `- ${url(i)}`, f).join("\n"), T = (n: number, f: (i: number) => string, from = 10) => many(n, f, from);
/** More than one sheet each. */
export const LONG: Slide[] = [
  { name: "addresses and code", md: split(U(12), fence(T(9, line))), tokens: { left: T(12, url), right: T(9, line) } },
  { name: "code and a picture", md: split(fence(T(14, line)), PIC), alone: 2, tokens: { left: T(14, line), right: [] } },
  { name: "a picture with addresses, and points", md: split(`${PIC}\n\n${U(8)}`, T(14, point).join("\n")), alone: 0, tokens: { left: T(8, url), right: [] } },
  { name: "mail and models, and points with code", md: split(T(7, (i) => `- ${mail(i)}`).concat(T(7, (i) => `- ${model(i)}`)).join("\n"), `${T(7, point).join("\n")}\n\n${fence(T(4, line))}`), tokens: { left: [...T(7, mail), ...T(7, model)], right: T(4, line) } },
  { name: "long words in a heading, a link and points that go on", md: split(`${T(9, point).join("\n")}\n\n${U(4)}`, `[${model(1)}](https://example.com/a)\n\n${T(12, point).join("\n")}`, undefined, ["The product", model(2)]), tokens: { left: T(4, url), right: [model(1), model(2)] } },
  // beside a table nothing breaks but code: its lines stay as they are when it goes to the next sheet
  { name: "a table that goes on", table: true, md: split(many(14, (i) => `- https://www.example.com/w${i}/anodised_aluminium_HX`).join("\n"), `${T(9, (i) => `- z${i}`).join("\n")}\n\n| Model | Price |\n| --- | --- |\n${T(6, (i) => `| m${i} | US$1.20 |`).join("\n")}`), tokens: { left: T(14, (i) => `https://www.example.com/w${i}/anodised_aluminium_HX`), right: [] } },
];
export const DECK = [...ALONE, ...[...SHORT, ...LONG].map((s) => s.md)].join("\n\n---\n\n");
