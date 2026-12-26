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
/** What is meant to look different when presented and on paper. */
export const meant = (t: string, s: Slide) => (t === "vault" && s.kind === "cover") || (t === "signal" && s.what === "code" && (s.kind === "cover" || s.kind === "center")) || (t === "emerald-editorial" && s.kind === "center" && ["chart", "bars", "lines", "table"].includes(s.what));
/** And on the web page. */
export const meantOnWeb = (t: string, s: Slide) => t === "vault" && s.kind === "cover";
/** The marks of charts: which colour each has. */
export const MARKS = ".wd-chart svg [style*='--wd-chart-']";
export const STILL = "*,*::before,*::after{transition:none!important;animation:none!important}.wd-rv{opacity:1!important;transform:none!important}";
