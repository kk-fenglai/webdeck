// The server's side of lib/form-edits.ts: every form that has more than one field is saved through here.
import { unstable_rethrow } from "next/navigation";
import { withTransaction, type Tx } from "@/lib/db";
import { UserError } from "@/lib/errors";
import { compare, type Edits, type Fields, type FormSaved } from "@/lib/form-edits";
import { msg, type Message } from "@/lib/i18n/errors";

/** Someone else changed the same fields since the form was opened. */
class Clash extends UserError {
  constructor(readonly theirs: Fields) { super(msg("form.changed")); }
}

/** One field holds what cannot be saved; the form says why below it. */
export class FieldError extends UserError {
  constructor(readonly field: string, said: Message) { super(said); }
}

const isEdit = (v: unknown): v is Edits[string] => !!v && typeof v === "object" && typeof (v as Edits[string]).was === "string" && typeof (v as Edits[string]).now === "string";

/** Whether this is what a form sends today. A page opened before an update sends its fields without what they said. */
export const isEdits = (raw: unknown): raw is Edits => !!raw && typeof raw === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(raw)) && Object.values(raw).every(isEdit);

/**
 * The fields to write over `current`, which must have been read under a row lock in the transaction that writes them.
 * Throws, so that nothing is written, when a field was changed elsewhere too. `extra` lets in names `current` does not have yet.
 */
export function toWrite(raw: unknown, current: Fields, extra: (name: string) => boolean = () => false): Fields {
  if (!isEdits(raw)) throw new UserError(msg("form.outdated"));
  if (!Object.keys(raw).every((name) => Object.hasOwn(current, name) || extra(name))) throw new UserError(msg("content.invalid"));
  const r = compare(raw, current);
  if ("theirs" in r) throw new Clash(r.theirs);
  return r.set;
}

/** Runs `write` in a transaction and answers the form: with the fields as they are now, or with why nothing was saved. */
export async function saveForm(write: (tx: Tx) => Promise<Fields>): Promise<FormSaved> {
  return answerForm(async () => ({ ok: true, fields: await withTransaction(write) }));
}

export async function answerForm(run: () => Promise<FormSaved>): Promise<FormSaved> {
  try {
    return await run();
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof Clash) return { ok: false, error: e.said, theirs: e.theirs };
    if (e instanceof FieldError) return { ok: false, error: e.said, field: e.field };
    if (e instanceof UserError) return { ok: false, error: e.said };
    if (e instanceof Error && e.message === "forbidden") return { ok: false, error: msg("forbidden") };
    throw e;
  }
}
