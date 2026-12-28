// How a form that is open in two places is saved: it sends only the fields its person changed, each with what it said when
// they opened it, and the server writes a field only while it still says that. Shared by server and browser code.
import type { Message } from "@/lib/i18n/errors";

/** A form's fields as the form shows them; a ticked box is "on", and a field that is not there says "". */
export type Fields = Record<string, string>;
export type Edits = Record<string, { was: string; now: string }>;
/** `fields`: what is saved now. `theirs`: the fields both sides changed, as someone else saved them; `field`: the one the error is about. Nothing was written. */
export type FormSaved = { ok: true; fields: Fields; to?: string } | { ok: false; error: Message; theirs?: Fields; field?: string };

const at = (fields: Fields, name: string) => (Object.hasOwn(fields, name) ? fields[name] : "");
const without = (fields: Fields, names: string[]): Fields => Object.fromEntries(Object.entries(fields).filter(([name]) => !names.includes(name)));

/** What to write of `edits` over `current`, or the fields that say something neither side of the edit knows. */
export function compare(edits: Edits, current: Fields): { set: Fields } | { theirs: Fields } {
  const set: Fields = {}, theirs: Fields = {};
  for (const [name, { was, now }] of Object.entries(edits)) {
    const saved = at(current, name);
    // already there: an earlier try arrived and only its answer was lost, or both wanted the same
    if (saved === now) continue;
    if (saved === was) set[name] = now; else theirs[name] = saved;
  }
  return Object.keys(theirs).length ? { theirs } : { set };
}

/**
 * An open form: `base` is what its fields said when they were last untouched, `mine` what the person made of some of them,
 * `sent` what is being saved now. A field in `sent` stays in `mine` also when it is typed back to what it said before.
 */
export type FormState = { base: Fields; mine: Fields; sent?: Edits };

export const shown = (s: FormState, name: string) => at(Object.hasOwn(s.mine, name) ? s.mine : s.base, name);

export function edit(s: FormState, changes: Fields): FormState {
  const mine = { ...s.mine, ...changes };
  return { ...s, mine: without(mine, Object.keys(changes).filter((name) => changes[name] === at(s.base, name) && !Object.hasOwn(s.sent ?? {}, name))) };
}

/** Takes back what the person made of a field. */
export const forget = (s: FormState, name: string): FormState => ({ ...s, mine: without(s.mine, [name]) });

export const sending = (s: FormState, sent: Edits): FormState => ({ ...s, sent });
/** `sent` was not saved: what was typed back meanwhile is no change any more. */
export const notSaved = (s: FormState): FormState => edit({ base: s.base, mine: {} }, s.mine);

export const editsOf = (s: FormState): Edits => Object.fromEntries(Object.entries(s.mine).map(([name, now]) => [name, { was: at(s.base, name), now }]));

/** The page was read again: untouched fields show the news, and the others remember what they were typed over. */
export function renew(s: FormState, fields: Fields): FormState {
  return { ...s, base: { ...fields, ...Object.fromEntries(Object.keys(s.mine).map((name) => [name, at(s.base, name)])) } };
}

/** `sent` was saved. What was typed since then stays, now over what was saved. */
export function saved(s: FormState, sent: Edits, fields: Fields): FormState {
  const rest = without(s.mine, Object.keys(sent).filter((name) => s.mine[name] === sent[name].now));
  const typedOver = Object.fromEntries(Object.keys(rest).filter((name) => !Object.hasOwn(sent, name)).map((name) => [name, at(s.base, name)]));
  return edit({ base: { ...fields, ...typedOver }, mine: {} }, rest);
}

/** The person's answer for one field that both sides changed. */
export function choose(s: FormState, name: string, theirs: string, side: "mine" | "theirs"): FormState {
  const base = { ...s.base, [name]: theirs };
  return side === "mine" ? edit({ ...s, base }, { [name]: shown(s, name) }) : { base, mine: without(s.mine, [name]) };
}
