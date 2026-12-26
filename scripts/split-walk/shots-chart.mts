import { fence, point } from "./decks.mts";
const C = "<!-- .class: center -->\n\n", T = "## Orders of the year\n\n", L = (n: number) => Array.from({ length: n }, (_, i) => point(i + 1)).join("\n") + "\n\n", BAR = "{{chart:bar}}";
export const SHOTS = { "centred, a chart": `${C}${T}${BAR}`, "centred, six lines and a chart": `${C}${T}${L(6)}${BAR}`, "centred, two charts": `${C}${T}${BAR}\n\n${BAR}`, "centred, a chart as a table": `${C}${T}{{chart:tab}}`, "code": `## The request\n\n${fence(["const quote = {", '    model: "HX-200",', "};"])}\n\nUse \`HX-200\` in the subject.` };
