// Temporary: what the studio asks of the router and the server, answered in the page. A save is taken as it is.
import { createElement, type ReactNode } from "react";

type Saved = { text: string; at: number };
/** `latest`: what a colleague saved meanwhile; the next save hears of it. `versions`: what going back gives. */
declare global { interface Window { saves: Saved[]; latest?: string; older?: string; failing?: boolean } }
window.saves = [];

const router = { refresh() {}, push() {}, replace() {}, prefetch() {}, back() {} };
const params = new URLSearchParams(location.search);
export const useRouter = () => router;
export const useSearchParams = () => params;
export const usePathname = () => location.pathname;
export default function Link({ href, children, ...rest }: { href: string; children?: ReactNode }) { return createElement("a", { ...rest, href }, children); }

export const saveReportText = async (_id: string, markdown: string) => {
  if (window.latest) { const latest = { markdown: window.latest, mark: "bo", changedAt: new Date().toISOString() }; window.latest = undefined; return { ok: false, latest }; }
  if (window.failing) return { ok: false, error: { code: "unknown" } };
  window.saves.push({ text: markdown, at: Date.now() });
  return { ok: true, value: { markdown, mark: String(window.saves.length), changedAt: new Date().toISOString() } };
};
export const restoreSlidesVersion = async () => { await new Promise((r) => setTimeout(r, 900)); return { ok: true, value: { markdown: window.older, mark: "old", data: { values: {}, charts: {} }, version: 3, before: 2 } }; };
const no = async () => ({ ok: true, value: null });
export { no as deleteReport, no as earlierVersions, no as setReportTheme, no as submitReport, no as keepReportText, no as updateValue, no as updateReportInfo, no as loadShare, no as searchCollaborators, no as grant, no as revoke, no as setVisibility, no as removeSource, no as deleteProject, no as reportOptions, no as startReport, no as startPage, no as deletePage, no as restorePageVersion, no as updatePageInfo };
export const unstable_isUnrecognizedActionError = () => false;
export const unstable_rethrow = () => {};
