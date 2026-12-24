// What a product card becomes when fields of its form were changed. Pure, no DB.
import type { CardField, productCards } from "@/lib/db/schema";
import type { Fields } from "@/lib/form-edits";
import { SPEC_FIELD } from "./cards";

type Card = typeof productCards.$inferSelect;

export const splitCerts = (s: string) => s.split(/[,，;/、]/).map((x) => x.trim()).filter(Boolean);

/** A value someone typed has no place in a file; one that reads the same keeps the place it came from. */
const field = (typed: string, before: CardField | null | undefined): CardField | null => {
  const value = typed.trim();
  return value ? { value, source: before?.value === value ? before.source : undefined } : null;
};

/** The columns for the changed fields in `set`, and no others: what is not in it stays as it is in the database. */
export function cardPatch(card: Card, set: Fields, userId: string): Partial<Card> {
  const patch: Partial<Card> = {};
  if (set.model?.trim()) patch.model = set.model.trim();
  if (set.name?.trim()) patch.name = set.name.trim();
  for (const k of ["category", "description"] as const) if (k in set) patch[k] = set[k].trim() || null;
  for (const k of ["priceRange", "moq", "leadTime", "packing"] as const) if (k in set) patch[k] = field(set[k], card[k]);
  if ("certs" in set) {
    const value = splitCerts(set.certs);
    patch.certs = value.length ? { value, source: card.certs?.value.join() === value.join() ? card.certs.source : undefined } : null;
  }
  if ("approved" in set) Object.assign(patch, set.approved ? { approved: true, approvedBy: userId, approvedAt: new Date() } : { approved: false, approvedBy: null, approvedAt: null });
  const specs = new Map<string, CardField | null>(Object.entries(card.specs));
  for (const [name, typed] of Object.entries(set)) if (name.startsWith(SPEC_FIELD)) specs.set(name.slice(SPEC_FIELD.length), field(typed, specs.get(name.slice(SPEC_FIELD.length))));
  patch.specs = Object.fromEntries([...specs].filter((e): e is [string, CardField] => e[1] !== null));
  return patch;
}
