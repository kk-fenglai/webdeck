import { SLIDES } from "./ink.mts";
import { split } from "./decks.mts";
const of = (k: string, w: string) => SLIDES.find((s) => s.kind === k && s.what === w)!.md;
const bars = of("plain", "bars"), both = split("{{chart:bar4}}", "{{chart:line4}}");
/** One picture for each theme, of the slides where its changes are. */
const ONE: Record<string, Record<string, string>> = {
  vault: process.env.BRAND ? { links: of("plain", "text"), cover: of("cover", "text") } : { "bars": bars, "center, bars": of("center", "bars"), list: of("plain", "list"), cover: of("cover", "text") },
  "cobalt-grid": { all: both, bars }, "biennale-yellow": { all: both, "center, bars": of("center", "bars") }, cartesian: { all: both, "center, list": of("center", "list") }, "blue-professional": { all: both },
  dark: { "center, bars": of("center", "bars") }, monochrome: { "center, bars": of("center", "bars") }, vellum: { all: both }, "emerald-editorial": { all: both, "cover, quote": of("cover", "quote") }, signal: { all: both, "center, bars": of("center", "bars") }, light: { all: both },
};
export const SHOTS = ONE[process.env.THEME!];
