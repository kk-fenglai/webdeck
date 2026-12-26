// Temporary: whom the notice names, before and now, in every theme.  notice.mts <browser>
import { before, build, check, done, launch, show, THEMES, type Engine } from "./lib.mts";
import { data, DECK, fence, line, many, PIC, point, split, url } from "./decks.mts";
const C = "<!-- .class: center -->\n\n", V = "<!-- .class: cover -->\n\n", T = "## Title\n\n", address = `https://www.example.com/${"catalogue_2027_".repeat(9)}`;
const word = "HX_200_ANODISED_ALUMINIUM_IN_EXPORT_CARTONS_OF_FIFTY_PIECES", tab = (...r: string[]) => [r[0], r[0].replace(/[^|]+/g, "---"), ...r.slice(1)].map((x) => `|${x}|`).join("\n");
const small = tab("Model|Price", "HX-200|US$1.20", "HX-250|US$1.68"), high = tab("Model|Price", ...many(20, (i) => `HX-${i}|US$1.20`)), head = tab([1, 2, 3, 4].map((i) => word + i).join("|"), "1|2|3|4");
const one = (at: number) => tab("Model|Drawing|Price", ...[0, 1, 2, 3].map((i) => `HX-${200 + i * 10}|${i === at ? address : "On request"}|US$1.20`));
// nothing of these may change
const SAME = [`${T}- one`, `${T}${address}`, `${C}${T}${address}`, `${T}${small}\n\n${address}`, `${C}${T}${address}\n\n${small}`, `${T}${many(20, point).join("\n")}`, `${T}${PIC}\n\n${many(12, point).join("\n")}`, `${T}${small}`, `${C}${T}${small}`, `${T}${high}`, `${C}${T}${high}`, `${T}${head}`, `${C}${T}${head}`, `${T}${fence([line(1)])}`, `${T}${fence(many(20, line))}`, `${V}# ${address}`, `${T}{{chart:bar}}\n\n{{chart:tab}}\n\n{{chart:bar}}`, split(small, PIC), split(`- ${url()}`, "- one"), split(`- ${url()}`, small), split(high, "- one"), ...DECK.split("\n\n---\n\n")];
const NEW = ["", C].flatMap((c) => [0, 1, 2, 3].map((i) => [`${c}${T}${one(i)}`, `HX-${200 + i * 10}`])), b = await launch(process.argv[2] as Engine), jobs = [...THEMES], said: string[] = [];
await Promise.all([0, 1].map(async () => { for (let t; (t = jobs.shift()); ) {
  const html = build([...SAME, ...NEW.map(([md]) => md)].join("\n\n---\n\n"), t, "en", data), got: any[][] = [];
  for (const h of [before(html), html]) { const p = await b.newPage({ viewport: { width: 1280, height: 720 } }); await show(p, h, "?mode=present"); await p.waitForTimeout(300); got.push(await p.evaluate(() => (window as any).webdeck.unfit())); await p.close(); }
  const [old, now] = got.map((u) => (n: number) => JSON.stringify(u.find((x) => x.slide === n) ?? null)), wide = (u: any[], n: number) => u.find((x) => x.slide === n)?.wide ?? "";
  SAME.forEach((md, i) => check(`${t} | the same: ${md.slice(0, 70)}`, old(i + 1) === now(i + 1), [old(i + 1), now(i + 1)]));
  NEW.forEach(([, name], i) => { const n = SAME.length + i + 1; check(`${t} | ${i < 4 ? "plain" : "centred"}, row ${(i % 4) + 1} is long`, wide(got[1], n).startsWith(name), wide(got[1], n)); check(`${t} | ${i} | the same but for the name`, now(n).replace(/"wide":"[^"]*"/, "") === old(n).replace(/"wide":"[^"]*"/, "")); });
  said.push(`${t}: ${SAME.filter((_, i) => now(i + 1) !== "null").length} of ${SAME.length} have a notice, ${NEW.filter(([, name], i) => !wide(got[0], SAME.length + i + 1).startsWith(name)).length} of ${NEW.length} were named wrongly before`);
} }));
await b.close(); console.log("N " + said.sort().join("\nN ")); done(THEMES.length * (SAME.length + NEW.length * 2));
