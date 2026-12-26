import { SLIDES } from "./ink.mts";
export const SHOTS = { "center, list": SLIDES.find((s) => s.kind === "center" && s.what === "list")!.md };
