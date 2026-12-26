import { SLIDES } from "./ink.mts";
const of = (w: string) => SLIDES.find((s) => s.kind === "cover" && s.what === w)!.md;
export const SHOTS = { "cover": of("text"), ...(process.env.BRAND ? {} : { "cover, list": of("list"), "cover, table": of("table"), "cover, chart": of("chart") }) };
