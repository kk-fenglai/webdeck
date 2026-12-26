// Temporary: the slides of this walk.
import { fence } from "./decks.mts";
export const BRANDS: [string, string][] = [["", "its own"], ["#ffffff", "light"], ["#f5d76e", "light"], ["#f97316", "light"], ["#ff5a1f", "light"], ["#3b82f6", "between"], ["#1677ff", "between"], ["#e8590c", "between"], ["#c92a2a", "between"], ["#5b1a2e", "dark"], ["#000000", "dark"]];
const T = 'Text with `code`, **bold**, *stressed*, [a link](https://example.com) <span class="wd-src">Source</span> <span class="wd-todo">Open</span>';
const kinds: Record<string, string> = { plain: "", center: "<!-- .class: center -->\n\n", cover: "<!-- .class: cover -->\n\n" }, tab = "| Head | Two |\n|---|---|\n| **HX-200** and [a link](https://example.com) | US$1.20 |", code = fence(["const a = 1;", "  run(a);"]);
export type Slide = { kind: string; what: string; md: string };
export const SLIDES: Slide[] = [...Object.entries(kinds).flatMap(([kind, c]) => [
  { kind, what: "text", md: `${c}# Quotation 2027\n\n### For Acme\n\n${T.replace("`code`, ", "")}` }, { kind, what: "list", md: `${c}## Terms\n\n- one **bold**\n- two\n\n1. three` },
  { kind, what: "chart", md: `${c}## Orders\n\n{{chart:bar}}` }, { kind, what: "bars", md: `${c}## Orders\n\n{{chart:bar4}}` }, { kind, what: "lines", md: `${c}## Orders\n\n{{chart:line4}}` }, { kind, what: "table", md: `${c}## Prices\n\n{{chart:tab}}\n\n${tab}` },
  { kind, what: "code", md: `${c}## Request\n\nUse \`HX-200\` here.\n\n${code}` }, { kind, what: "quote", md: `${c}## Said\n\n> ${T.replace("`code`, ", "")}\n\nAcme` }]),
  { kind: "split", what: "text", md: `<!-- .class: split -->\n\n## Terms\n\n### A\n\n${T}\n\n{{chart:bar}}\n\n### B\n\n${code}\n\n${tab}` }];
const four = (s: Slide) => ["bars", "lines"].includes(s.what), links = (s: Slide) => ["text", "table", "quote"].includes(s.what);
/** What is meant to look different on paper. */
const LINES = !!process.env.LINES; // against the commit that already had the colours: only the lines of these two themes change
/** Lines that are dashed, with their samples in the legend: what is in the drawing moves. */
export const dashedLines = (t: string, s: Slide) => ["cartesian", "monochrome"].includes(t) && s.what === "lines";
export const meantOnPaper = (t: string, s: Slide, brand?: string): boolean => dashedLines(t, s) || (!LINES && colours(t, s, brand));
const colours = (t: string, s: Slide, brand?: string): boolean => t === "vault" ? s.kind !== "cover" && (four(s) || s.what === "list" || (/^#(f5d76e|fbfaf6)$/.test(brand ?? "") && links(s)))
  : t === "emerald-editorial" ? four(s) && s.kind !== "center" : !["dark", "monochrome"].includes(t) && four(s);
/** When presented: also the page number on a cover of vault. */
export const meant = (t: string, s: Slide, brand?: string): boolean => (!LINES && t === "vault" && s.kind === "cover") || meantOnPaper(t, s, brand);
/** And on the web page, where the links of vault have no colour of their own. */
export const meantOnWeb = (t: string, s: Slide): boolean => dashedLines(t, s) || (!LINES && coloursOnWeb(t, s));
const coloursOnWeb = (t: string, s: Slide): boolean => t === "vault" ? s.kind !== "cover" && (four(s) || s.what === "list" || (s.kind === "center" && s.what === "chart"))
  : t === "dark" || t === "monochrome" ? four(s) && s.kind === "center"
  : t === "cartesian" ? four(s) || (s.what === "list" && s.kind !== "cover")
  : t === "emerald-editorial" ? (four(s) && s.kind !== "center") || (s.kind === "cover" && s.what === "quote") : four(s);
/** The marks of charts: which colour each has. */
export const MARKS = ".wd-chart svg [style*='--wd-chart-']";
export const STILL = "*,*::before,*::after{transition:none!important;animation:none!important}.wd-rv{opacity:1!important;transform:none!important}";
