// What each form shows of a row, field by field. The page and the server read a row the same way, so that a field that
// nobody touched compares equal.
import { createHash } from "node:crypto";
import type { decks, departments, glossary, members, orgs, productCards, publications, users } from "@/lib/db/schema";
import { DEFAULT_BRAND } from "@/lib/brand-defaults";
import type { Fields } from "@/lib/form-edits";
import { dayIn } from "@/lib/i18n/core";
import { momentIn } from "@/lib/i18n/time-zone";
import { SPEC_FIELD } from "@/lib/knowledge/cards";
import { DEFAULT_DOC_DEFAULTS, DEFAULT_SPACE_SETTINGS } from "@/lib/slides/permissions-core";
import type { SpaceSettings } from "@/lib/slides/types";

const box = (on: boolean) => (on ? "on" : "");

export const cardFields = (c: typeof productCards.$inferSelect): Fields => ({
  model: c.model, name: c.name, category: c.category ?? "", description: c.description ?? "",
  priceRange: c.priceRange?.value ?? "", moq: c.moq?.value ?? "", leadTime: c.leadTime?.value ?? "", packing: c.packing?.value ?? "",
  certs: c.certs?.value.join(", ") ?? "", approved: box(c.approved),
  ...Object.fromEntries(Object.entries(c.specs).map(([k, v]) => [SPEC_FIELD + k, v.value])),
});

/** A glossary entry: `t_en` and so on, and its note. */
export const termFields = (g: Pick<typeof glossary.$inferSelect, "translations" | "note">): Fields => ({
  ...Object.fromEntries(Object.entries(g.translations).map(([lang, v]) => [`t_${lang}`, v])), note: g.note ?? "",
});

export const brandFields = (o: Pick<typeof orgs.$inferSelect, "name" | "brand" | "settings">): Fields => ({
  name: o.name, companyName: o.brand.companyName ?? "", primary: o.brand.primary ?? DEFAULT_BRAND.primary, secondary: o.brand.secondary ?? DEFAULT_BRAND.secondary,
  website: o.brand.website ?? "", defaultLang: o.settings.defaultLang ?? "en", repeatNotifyMinutes: String(o.settings.repeatNotifyMinutes ?? 60),
});

export function docDefaultFields(o: Pick<typeof orgs.$inferSelect, "settings">): Fields {
  const d = { ...DEFAULT_DOC_DEFAULTS, ...o.settings.docDefaults };
  return { externalShare: box(d.externalShare), addCollaborators: d.addCollaborators, internalOnly: box(d.internalOnly), download: d.download, watermark: box(d.watermark) };
}

export const departmentFields = (d: Pick<typeof departments.$inferSelect, "name" | "cadence">): Fields => ({ name: d.name, cadence: d.cadence });
export const NEW_DEPARTMENT = departmentFields({ name: "", cadence: "weekly" });

export function spaceFields(s: SpaceSettings | undefined): Fields {
  const d = { ...DEFAULT_SPACE_SETTINGS, ...s };
  return { defaultMemberLevel: d.defaultMemberLevel, allowExternalShare: box(d.allowExternalShare), allowDownload: box(d.allowDownload), watermark: box(d.watermark) };
}

export const profileFields = (u: Pick<typeof users.$inferSelect, "name">, m: Pick<typeof members.$inferSelect, "title">): Fields => ({ name: u.name ?? "", title: m.title ?? "" });

export const pageInfoFields = (d: Pick<typeof decks.$inferSelect, "title" | "departmentId">): Fields => ({ title: d.title, departmentId: d.departmentId ?? "" });
export const slidesInfoFields = (d: Pick<typeof decks.$inferSelect, "title" | "departmentId" | "period" | "customerName" | "customerCountry">): Fields => ({
  ...pageInfoFields(d), period: d.period ?? "", customerName: d.customerName ?? "", customerCountry: d.customerCountry ?? "",
});

/**
 * The last second of a day in a time zone, or null when it cannot be kept and shown as that day: no such day, or a year
 * that has not four digits, there or in UTC, as the database gets it. Counted back from the next day, because 23:59:59 comes twice where the clock goes back at midnight.
 */
export function endOfDay(date: string, timeZone: string): Date | null {
  const start = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(start)) return null;
  const next = new Date(start + 86_400_000).toISOString().slice(0, -".000Z".length);
  const end = new Date(momentIn(timeZone, next).getTime() - 1000);
  return dayIn(timeZone, end) === date && end.getUTCFullYear() <= 9999 ? end : null;
}
const passwordMark = (hash: string) => createHash("sha256").update(hash).digest("hex").slice(0, 16);
/** `expiresAt` is the day the link stops opening in `timeZone`: a form is compared in the zone it was shown in. `password` never says the password: only that there is one, and which, so that a new one shows as a change. */
export const linkFields = (p: Pick<typeof publications.$inferSelect, "expiresAt" | "requireEmail" | "passwordHash"> | null | undefined, timeZone: string): Fields => ({
  expiresAt: p?.expiresAt ? dayIn(timeZone, p.expiresAt) : "", requireEmail: box(p?.requireEmail ?? false), password: p?.passwordHash ? passwordMark(p.passwordHash) : "",
});
