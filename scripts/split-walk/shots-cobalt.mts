import { SLIDES } from "./ink.mts";
import { split } from "./decks.mts";
const of = (k: string, w: string) => SLIDES.find((s) => s.kind === k && s.what === w)!.md;
export const SHOTS = { bars: of("plain", "bars"), lines: of("plain", "lines"), "center, bars": of("center", "bars"), "cover, lines": of("cover", "lines"), "two columns": split("{{chart:bar4}}", "{{chart:line4}}") };
