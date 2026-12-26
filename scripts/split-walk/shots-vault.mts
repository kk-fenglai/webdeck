import { SLIDES } from "./ink.mts";
const of = (w: string) => SLIDES.find((s) => s.kind === "cover" && s.what === w)!.md;
export const SHOTS = process.env.WEB ? { "web cover": of("text"), "web cover, table": of("table") } : { ...(process.env.BRAND ? { "cover": of("text") } : { "cover": of("text"), "cover, list": of("list"), "cover, table": of("table") }), "cover, bars": of("bars"), "cover, lines": of("lines") };
