import { today } from "@/lib/i18n/server";
import type { DocDefaults, SpaceSettings } from "./types";

/** What marks slides and pages as seen or exported by this person, when the space or company asks for it: their name, and the day it is where they are. */
export async function watermarkFor(user: { name: string | null; email: string }, access: { space: SpaceSettings | null; docDefaults: DocDefaults }) {
  return access.space?.watermark || access.docDefaults.watermark ? { name: user.name || user.email, date: await today() } : null;
}
