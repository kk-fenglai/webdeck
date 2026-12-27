// What the studio asks of the router and the server, answered in the page. `server` is the one draft there is; `wait` is how long an answer takes.
import { createElement, type ReactNode } from "react";

type Data = { values: Record<string, { key: string; label: string; value: number; edited?: object }>; charts: object };
type Server = { text: string; at: number; mark: string; data: Data; saves: string[]; wait: number; down?: boolean; theirs?: (text: string) => string };
declare global { interface Window { server: Server; answer: (more?: object) => void } }
const now = () => new Date(Date.now()).toISOString();
const wait = () => new Promise((r) => setTimeout(r, window.server.wait));

const router = { refresh() { setTimeout(() => window.answer(), window.server.wait); }, push() {}, replace() {}, prefetch() {}, back() {} };
const params = new URLSearchParams(location.search);
export const useRouter = () => router;
export const useSearchParams = () => params;
export const usePathname = () => location.pathname;
export default function Link({ href, children, ...rest }: { href: string; children?: ReactNode }) { return createElement("a", { ...rest, href }, children); }

export const saveReportText = async (_id: string, markdown: string, base: string) => {
  const s = window.server;
  await wait();
  if (window.held) return { ok: false, busy: true, error: { code: "unknown" } };
  if (s.down) return { ok: false, error: { code: "unknown" } };
  if (base !== s.mark) return { ok: false, error: { code: "slides.changed" }, latest: { markdown: s.text, mark: s.mark, changedAt: now() } };
  window.overwritten.push(...window.others.filter((words) => !markdown.includes(words)));
  Object.assign(s, { text: markdown, mark: `m${s.saves.length + 1}`, at: Date.now() });
  s.saves.push(markdown);
  const value = { markdown, mark: s.mark, changedAt: now() };
  await wait();
  return { ok: true, value };
};
export const keepReportText = async () => { await window.gate; await wait(); return { ok: true, value: null }; };
export const updateValue = async (_id: string, key: string, value: number) => {
  await window.gate;
  await wait();
  const s = window.server, v = s.data.values[key];
  s.data = { ...s.data, values: { ...s.data.values, [key]: { ...v, value, edited: { by: "ann", at: now(), from: v.value } } } };
  return { ok: true, value: s.data };
};
export const restoreSlidesVersion = async () => { await wait(); return { ok: true, value: { markdown: window.server.text, mark: window.server.mark, data: window.server.data, version: 3, before: 2 } }; };
const no = async () => ({ ok: true, value: null });
export { no as deleteReport, no as earlierVersions, no as setReportTheme, no as submitReport, no as updateReportInfo, no as loadShare, no as searchCollaborators, no as grant, no as revoke, no as setVisibility, no as removeSource, no as deleteProject, no as reportOptions, no as startReport, no as startPage, no as deletePage, no as restorePageVersion, no as updatePageInfo };
export const unstable_isUnrecognizedActionError = () => false;
export const unstable_rethrow = () => {};

/** Whether the AI writes for somebody else now, and how long a theme takes to come. */
declare global { interface Window { held: boolean; themeWait: number; theirs: (from: string, to: string) => void } }
/** What somebody else wrote, and what of it was saved over. */
declare global { interface Window { others: string[]; overwritten: string[]; earlier: string[] } }
window.others = [];
window.overwritten = [];
/** Texts the server had before somebody else changed them: a page that still shows one of them has nothing unsaved. */
window.earlier = [];
window.held = false;
window.themeWait = 0;
/** What an answer waits for, when a test says so. */
declare global { interface Window { gate?: Promise<void>; open_: () => void; close_: () => void } }
window.close_ = () => { window.gate = new Promise((r) => { window.open_ = () => { window.gate = undefined; r(); }; }); };
window.theirs = (from, to) => { const s = window.server; if (!s.text.includes(from)) throw new Error(`no ${from}`); window.earlier.push(s.text); /* their own words, changed again by them */ window.others = [...window.others.filter((words) => !words.includes(from)), to]; Object.assign(s, { text: s.text.replace(from, to), mark: `t${Math.random()}`, at: Date.now() }); };
const real = window.fetch.bind(window);
window.fetch = async (url: RequestInfo | URL, init?: RequestInit) => {
  const path = String(url);
  if (path.endsWith("/lock")) return Response.json({ state: window.held ? "held" : "free", ...(window.held ? { name: "Bo", elapsedMs: 1000 } : {}), versionId: null, changedAt: new Date(window.server.at).toISOString() });
  if (path.startsWith("/api/themes/")) { await window.gate; return new Response(`:root{--came:${JSON.stringify(path)}}`); }
  return real(url, init);
};
