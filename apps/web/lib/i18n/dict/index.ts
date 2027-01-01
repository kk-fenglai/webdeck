import { LANDING } from "./landing";
import { SHELL } from "./shell";
import { AUTH } from "./auth";
import { DASHBOARD } from "./dashboard";
import { DECK } from "./deck";
import { KNOWLEDGE } from "./knowledge";
import { SETTINGS } from "./settings";
import { REPORTS } from "./slides";
import { PAGES } from "./pages";
import { THEMES } from "./themes";
import { SITE_ADMIN } from "./site-admin";

const PARTS = { LANDING, SHELL, AUTH, DASHBOARD, DECK, KNOWLEDGE, SETTINGS, REPORTS, PAGES, THEMES, SITE_ADMIN };

/** Chinese source string → English. One key means one translation everywhere. */
export const DICT: Record<string, string> = Object.assign({}, ...Object.values(PARTS));

/** Keys defined twice with different English (checked by scripts / dev only). */
export function dictConflicts() {
  const seen = new Map<string, [string, string]>();
  const out: string[] = [];
  for (const [part, d] of Object.entries(PARTS)) for (const [k, v] of Object.entries(d)) {
    const prev = seen.get(k);
    if (prev && prev[1] !== v) out.push(`${k}: ${prev[0]}="${prev[1]}" vs ${part}="${v}"`);
    else seen.set(k, [part, v]);
  }
  return out;
}
