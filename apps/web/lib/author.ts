// Who the pages of an org are by, as the AI is told.
import type { orgs } from "@/lib/db/schema";

/** The name of a personal space whose person has not given one. It stands for no name, so the AI never gets it. */
export const UNNAMED_SPACE = { zh: "WebDeck 用户", en: "WebDeck user" };

export type Author = { kind: "company"; name: string } | { kind: "person"; name: string } | { kind: "unnamed-person" };

export function authorOf(org: Pick<typeof orgs.$inferSelect, "name" | "brand" | "settings">): Author {
  if (!org.settings.personalOf) return { kind: "company", name: org.brand.companyName || org.name };
  return Object.values(UNNAMED_SPACE).includes(org.name) ? { kind: "unnamed-person" } : { kind: "person", name: org.name };
}

/** The prompt's line about an author without a company. The system prompts say "employee", so it says who that is. */
export function personLine(author: Exclude<Author, { kind: "company" }>): string {
  const name = author.kind === "person"
    ? `Their name is ${author.name} (a known fact: where the page names its author or sender, use it instead of a placeholder). It is a person's name: never present it as a company, a brand or a team.`
    : "Their name is not known: do not make one up.";
  return `The author (the "employee" in your instructions) is an individual without a company. ${name} Unless the instruction or a file names one, do not write a company for the author, and do not leave a placeholder for one.`;
}
