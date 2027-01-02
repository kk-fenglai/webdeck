// Whether the public link shows what the studio shows: the one place that decides it, for slides and free pages. Pure, no DB.
import { isDeepStrictEqual } from "node:util";
import { esc } from "../../../../packages/deck/src/html";
import { getTheme, parseTheme } from "../../../../packages/deck/src/themes";
import type { DeckData } from "../../../../packages/deck/src/data";
import { companyOf, customerOf, publishedCompany, publishedTitle } from "../public-html";

export type SlidesDraft = {
  kind: "slides";
  title: string;
  theme: string;
  customerName?: string | null;
  company?: string;
  brand?: { primary?: string; secondary?: string };
  markdown: string;
  data: DeckData;
};

export type PageDraft = {
  kind: "page";
  title: string;
  html?: string;
  currentVersionId?: string | null;
  company?: string;
};

export type DraftSnapshot = SlidesDraft | PageDraft;

export type LiveSnapshot = {
  versionId?: string;
  markdown?: string;
  html: string;
  data?: DeckData | null;
  slideTitles?: string[];
  title?: string | null;
  company?: string;
};

export type PublishState = "published" | "outdated" | "revoked" | "draft";

/** Single source of truth for a project's link status, shared by project cards and the publish panel. */
export function publishState(o: { published: boolean; revoked?: boolean; outdated?: boolean }): PublishState {
  if (o.published) return o.outdated ? "outdated" : "published";
  return o.revoked ? "revoked" : "draft";
}

/** Single check for whether a published project (slides or free page) has unpublished edits. */
export function hasUnpublishedChanges(draft: DraftSnapshot, live: LiveSnapshot): boolean {
  if (draft.kind === "page") {
    const liveTitle = live.title !== undefined ? live.title : publishedTitle({ kind: "page", html: live.html, slideTitles: live.slideTitles ?? [] }, draft.title);
    const liveCompany = live.company ?? (draft.company !== undefined && live.slideTitles
      ? publishedCompany({ kind: "page", html: live.html, slideTitles: live.slideTitles }, draft.company)
      : undefined);
    const contentDiff = draft.html !== undefined ? draft.html !== live.html : draft.currentVersionId !== live.versionId;
    return contentDiff
      || liveTitle !== draft.title
      || (draft.company !== undefined && liveCompany !== undefined && draft.company !== liveCompany);
  }
  // Edits in the studio and in the data panel make no version, so version numbers cannot tell; the content does. A
  // version keeps its title, theme, customer, company and brand colours only in its HTML.
  const theme = parseTheme(draft.theme);
  const tag = live.html.match(/<html\b[^>]*>/)?.[0] ?? "";
  const colour = (name: string) => tag.match(new RegExp(`--${name}:([^;"]*)`))?.[1];
  const branded = getTheme(theme).brand;
  const liveCompany = companyOf(live.html);
  const brand = draft.brand ?? {};
  return draft.markdown !== (live.markdown ?? "")
    || !isDeepStrictEqual(draft.data, live.data ?? { values: {}, charts: {} })
    || !live.html.includes(`<title>${esc(draft.title)}</title>`)
    || !tag.includes(` data-theme="${theme}"`)
    || (draft.customerName !== undefined && (draft.customerName || null) !== customerOf(live.html))
    || (draft.company !== undefined && liveCompany !== null && draft.company !== liveCompany)
    || (branded && draft.brand !== undefined && (colour("wd-brand") !== (brand.primary ? esc(brand.primary) : undefined) || colour("wd-brand-2") !== (brand.secondary ? esc(brand.secondary) : undefined)));
}

/** `live` is the version the link serves; a free page's comes with the title and company its readers see. */
export const liveIsOutdated = hasUnpublishedChanges;
