// Whether the public link shows what the studio shows. Pure, no DB.
import { isDeepStrictEqual } from "node:util";
import { esc } from "../../../../packages/deck/src/html";
import { parseTheme } from "../../../../packages/deck/src/themes";
import type { DeckData } from "../../../../packages/deck/src/data";
import { publishedTitle } from "../public-html";

/**
 * Whether the slides changed since `live` was published. Edits in the studio and in the data panel make no version, so
 * version numbers cannot tell; the content does. A version keeps its title and theme only in its HTML.
 */
export function liveIsOutdated(draft: { title: string; theme: string; markdown: string; data: DeckData }, live: { markdown: string; html: string; data: DeckData | null }): boolean {
  return draft.markdown !== live.markdown
    || !isDeepStrictEqual(draft.data, live.data ?? { values: {}, charts: {} })
    || !live.html.includes(`<title>${esc(draft.title)}</title>`)
    || !live.html.includes(` data-theme="${draft.theme}"`);
}

export type DraftSnapshot =
  | { kind: "slides"; title: string; theme: string; markdown: string; data: DeckData }
  | { kind: "page"; title: string; currentVersionId: string | null };

export type LiveSnapshot = {
  versionId?: string;
  markdown: string;
  html: string;
  data: DeckData | null;
  slideTitles?: string[];
  title?: string;
};

export type PublishState = "published" | "outdated" | "revoked" | "draft";

/** Single source of truth for a project's link status, shared by project cards and the publish panel. */
export function publishState(o: { published: boolean; revoked?: boolean; outdated?: boolean }): PublishState {
  if (o.published) return o.outdated ? "outdated" : "published";
  return o.revoked ? "revoked" : "draft";
}

/** Single check for whether a published project (slides or free page) has unpublished edits. */
export function hasUnpublishedChanges(draft: DraftSnapshot, live: LiveSnapshot): boolean {
  if (draft.kind === "slides") {
    return liveIsOutdated({ ...draft, theme: parseTheme(draft.theme) }, live);
  }
  const liveTitle = live.title ?? publishedTitle({ kind: "page", html: live.html, slideTitles: live.slideTitles ?? [] }, draft.title);
  return draft.currentVersionId !== live.versionId || liveTitle !== draft.title;
}
