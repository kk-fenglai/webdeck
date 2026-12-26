import { SLIDES } from "./ink.mts";
export const SHOTS = Object.fromEntries(["center", "cover"].map((k) => [`${k}, code`, SLIDES.find((s) => s.kind === k && s.what === "code")!.md]));
