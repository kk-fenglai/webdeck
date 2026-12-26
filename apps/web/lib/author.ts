// Who the pages of an org are by, as their readers and the AI are told.
import type { orgs } from "@/lib/db/schema";

/** The name of a personal space whose person has not given one. It stands for no name, so neither the AI nor a reader ever gets it. */
export const UNNAMED_SPACE = { zh: "Allpage 用户", en: "Allpage user" };
/** The same while the product was called WebDeck. Spaces made then have it in the database, and so do the pages they published. */
const FORMERLY = new Map([["WebDeck 用户", UNNAMED_SPACE.zh], ["WebDeck user", UNNAMED_SPACE.en]]);

/** The name of a space as people read it now, from the one it was stored with. */
export const spaceNameNow = (stored: string): string => FORMERLY.get(stored) ?? stored;

/** Whether a space only has the name that stands for none. */
export const isUnnamed = (name: string): boolean => Object.values(UNNAMED_SPACE).includes(spaceNameNow(name));

/** What a space is called, or null when nobody has named it. Whoever needs words for a space without a name chooses them. */
export const givenName = (org: Pick<typeof orgs.$inferSelect, "name">): string | null => (isUnnamed(org.name) ? null : org.name);

/** Who a page is from, as its readers are told: the company's public name, else the name of the space, else null. */
export const senderOf = (org: Pick<typeof orgs.$inferSelect, "name" | "brand">): string | null => org.brand.companyName || givenName(org);

export type Author = { kind: "company"; name: string } | { kind: "person"; name: string } | { kind: "unnamed-person" };

export function authorOf(org: Pick<typeof orgs.$inferSelect, "name" | "brand" | "settings">): Author {
  const company = org.settings.personalOf ? null : senderOf(org), name = company ?? givenName(org);
  if (!name) return { kind: "unnamed-person" };
  return { kind: company ? "company" : "person", name };
}

/** The prompt's line about an author without a company. The system prompts say "employee", so it says who that is. */
export function personLine(author: Exclude<Author, { kind: "company" }>): string {
  const name = author.kind === "person"
    ? `Their name is ${author.name} (a known fact: where the page names its author or sender, use it instead of a placeholder). It is a person's name: never present it as a company, a brand or a team.`
    : "Their name is not known: do not make one up.";
  return `The author (the "employee" in your instructions) is an individual without a company. ${name} Unless the instruction or a file names one, do not write a company for the author, and do not leave a placeholder for one.`;
}
