import { SLIDES } from "./ink.mts";
export const SHOTS = { "center, chart": SLIDES.find((s) => s.kind === "center" && s.what === "chart")!.md };
