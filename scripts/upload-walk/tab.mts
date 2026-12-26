// Temporary: a browser window for walk.mts, and what a person sees and does in it.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { translate, type Lang } from "../../apps/web/lib/i18n/core";

export const until = async (ok: () => Promise<boolean> | boolean, ms = 20_000) => { for (const end = Date.now() + ms; ;) { if (await ok()) return true; if (Date.now() >= end) return false; await new Promise((r) => setTimeout(r, 100)); } };
export const flat = (s: string | null) => (s ?? "").replace(/\s+/g, " ").trim();

/** Counts what the page asks for from the moment it asks, and marks the document, so that a page loaded anew is noticed. */
export const BEFORE_LOAD = `(() => { const real = window.fetch; window.walkAsked = [];
  window.fetch = function (input) { window.walkAsked.push(new URL(input.url ?? input, location.href).pathname); return real.apply(this, arguments); }; })()`;
/** A browser run by a program never hides its page, so the page is told as a browser tells it. Gives how often it asked for `path` at that moment. */
const AWAY = `(away, path) => { const before = window.walkAsked.length;
  if (away) { Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }); }
  else { delete document.hidden; delete document.visibilityState; }
  document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
  return window.walkAsked.slice(before).filter((p) => p === path).length; }`;

export type File = { name: string; text: string };

export async function openTab(context: any, o: { site: string; lang: Lang; phone: boolean; note: (what: string) => void }) {
  const t = (zh: string, more?: Record<string, string | number>) => translate(o.lang, zh, more);
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  /** What the browser asked before leaving the page; with `stay` the person answers that they stay. */
  const leaving = { asked: 0, stay: false };
  page.on("dialog", (d: any) => { if (d.type() === "beforeunload") { leaving.asked++; if (leaving.stay) return void d.dismiss(); } void d.accept(); });
  page.on("pageerror", (e: any) => o.note(`page error: ${String(e).slice(0, 300)}`));
  const requests: string[] = [];
  page.on("request", (r: any) => requests.push(new URL(r.url()).pathname));
  const settle = () => page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});

  const form = page.locator("form", { has: page.locator("input[name=files]") });
  const uploadButton = form.locator("button[type=submit]");
  const row = (name: string) => page.locator("ul.divide-y > li", { hasText: name });
  const tools = page.locator(`aside[aria-label="${t("工具")}"]`);
  const upload = {
    form, button: uploadButton, says: form.locator("[role=status]"), sending: form.locator("button[type=submit] + p"), chosen: form.locator("label > span").last(),
    choose: (...files: File[]) => form.locator("input[name=files]").setInputFiles(files.map((f) => ({ name: f.name, mimeType: "text/csv", buffer: Buffer.from(f.text) }))),
    send: async (...files: File[]) => { await upload.choose(...files); await uploadButton.click(); },
    /** The button can be clicked again and says what it does. */
    ready: () => until(async () => await uploadButton.isEnabled() && flat(await uploadButton.innerText()) === t("上传并抽取")),
  };
  return {
    context, page, row, tools, upload, leaving,
    go: async (path: string) => { await page.goto(o.site + path, { waitUntil: "load", timeout: 60_000 }); await settle(); await page.evaluate("window.walkHere = true"); },
    /** Whether this is still the document that was opened last. */
    here: () => page.evaluate("window.walkHere === true") as Promise<boolean>,
    at: () => { const u = new URL(page.url()); return u.pathname + u.search; },
    text: async () => flat(await page.locator("body").innerText()),
    /** How often the browser has sent a request for this path. */
    asked: (path: string) => requests.filter((p) => p === path).length,
    away: (away: boolean, path: string) => page.evaluate(`(${AWAY})(${away}, ${JSON.stringify(path)})`) as Promise<number>,
    progress: page.locator("p[role=status].note"),
    stage: (name: string) => row(name).locator("span.pill.bg-surface"),
    stageIs: (name: string, words: string, ms?: number) => until(async () => await row(name).count() === 1 && flat(await row(name).locator("span.pill.bg-surface").innerText()) === words, ms),
    again: (name: string) => row(name).getByRole("button", { name: t("重新抽取"), exact: true }),
    /** On a phone the side panes of a studio are drawers over the page. */
    showTools: async () => { if (o.phone && !await tools.isVisible()) await page.locator("header").getByRole("button", { name: t("工具"), exact: true }).click(); },
    panel: (zh: string) => tools.getByRole("group", { name: t("工具"), exact: true }).getByRole("button", { name: t(zh), exact: true }),
    composer: tools.locator("form[aria-busy] textarea"),
    send: tools.locator(`form[aria-busy] button[aria-label="${t("发送")}"]`),
    /** The slide titles of a studio, also while their pane is a closed drawer. */
    titles: async () => flat((await page.locator(`aside[aria-label="${t("页面")}"] nav`).allTextContents()).join(" ")),
    /** These exact words, where they can be seen. */
    shown: (words: string) => page.getByText(words, { exact: true }).filter({ visible: true }).first(),
  };
}
export type Window = Awaited<ReturnType<typeof openTab>>;

/** Whether all of an element's words can be seen once it is scrolled to: inside the window, nothing cut off, nothing on top, and nothing to scroll sideways. */
export const allSeen = (line: any): Promise<{ ok: boolean; why: unknown }> => line.evaluate((p: HTMLElement) => {
  p.scrollIntoView({ block: "center" });
  const range = document.createRange();
  range.selectNodeContents(p);
  const lines = [...range.getClientRects()].filter((r) => r.width > 0).map((r) => ({
    left: r.left, right: r.right, top: r.top, bottom: r.bottom,
    on: [r.left + 2, (r.left + r.right) / 2, r.right - 2].every((x) => { const e = document.elementFromPoint(x, (r.top + r.bottom) / 2); return !!e && (e === p || p.contains(e)); }),
    inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight,
  }));
  const cut = p.scrollWidth > p.clientWidth + 1 && getComputedStyle(p).display !== "inline";
  const wide = [document.documentElement, ...document.querySelectorAll("main")].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => `${e.tagName} ${e.scrollWidth} in ${e.clientWidth}`);
  return { ok: lines.length > 0 && !cut && !wide.length && lines.every((l) => l.on && l.inside), why: { cut, wide, lines } };
});
