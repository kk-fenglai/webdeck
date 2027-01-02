// Imported before anything of the app by tests that use a studio the way a person does: the real component in React, with
// a tab that has storage, an address and a history. Not a browser: elements only hold what React gives them, nothing is
// laid out, and the router below does what Next's does for an address with other parameters. Real browsers are walked
// through by hand.
import "./db/test-db";
import { after } from "node:test";
import { act, createElement, type ComponentType, type ReactNode } from "react";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { I18nProvider } from "@/components/i18n";
import { SlidesStudio, type StudioMessage } from "@/components/slides-studio";
import { PageStudio } from "@/components/page-studio";
import { markOf } from "./slides/draft";
import type { Money } from "./receipt";
import type { VersionRow } from "./slides/version-list";
import type { Lang } from "./i18n/core";

export type Kind = "slides" | "page";
type Handler = (event: object) => void;
type Props = Record<string, unknown> & { onClick?: Handler; onChange?: Handler; onSubmit?: Handler; onClose?: Handler };

/** The text of what asked to be brought into view, by every tab. */
const brought: string[] = [];

/** An element as React sees one: it holds children, attributes and React's own notes on it. */
class Node {
  nodeType = 1; childNodes: Node[] = []; parentNode: Node | null = null; attributes = new Map<string, string>(); data = "";
  style = { setProperty() {} }; namespaceURI = "http://www.w3.org/1999/xhtml"; open = false; clientWidth = 0; scrollHeight = 0;
  readonly nodeName: string;
  constructor(readonly tagName: string, readonly ownerDocument: unknown) { this.nodeName = tagName; }
  get firstChild(): Node | null { return this.childNodes[0] ?? null; }
  get lastChild(): Node | null { return this.childNodes.at(-1) ?? null; }
  get nextSibling(): Node | null { const all = this.parentNode?.childNodes ?? []; return all[all.indexOf(this) + 1] ?? null; }
  get textContent(): string { return this.nodeType === 3 ? this.data : this.childNodes.map((n) => n.textContent).join(""); }
  set textContent(text: string) { this.childNodes = []; if (text) this.appendChild(textNode(text, this.ownerDocument)); }
  get nodeValue() { return this.data; }
  set nodeValue(text: string) { this.data = text; }
  insertBefore(child: Node, before: Node | null): Node {
    child.parentNode?.removeChild(child);
    this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, child);
    child.parentNode = this;
    return child;
  }
  appendChild(child: Node): Node { return this.insertBefore(child, null); }
  removeChild(child: Node): Node { this.childNodes = this.childNodes.filter((n) => n !== child); child.parentNode = null; return child; }
  setAttribute(name: string, value: string) { this.attributes.set(name, String(value)); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  toggleAttribute(name: string, on: boolean) { if (on) this.setAttribute(name, ""); else this.removeAttribute(name); }
  hasAttribute(name: string) { return this.attributes.has(name); }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  heard = new Map<string, Set<Handler>>();
  addEventListener(type: string, f: Handler) { this.heard.set(type, (this.heard.get(type) ?? new Set()).add(f)); }
  removeEventListener(type: string, f: Handler) { this.heard.get(type)?.delete(f); }
  contains(n: unknown) { return this.all().includes(n as Node); }
  scrollIntoView() { brought.push(this.textContent); }
  setSelectionRange() {}
  append(...nodes: Node[]) { nodes.forEach((n) => this.appendChild(n)); }
  remove() { this.parentNode?.removeChild(this); }
  focus() { (this.ownerDocument as { activeElement: unknown }).activeElement = this; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  showModal() { this.open = true; }
  close() { this.open = false; this.props.onClose?.({ target: this, currentTarget: this }); }
  get props(): Props { return (Object.entries(this).find(([k]) => k.startsWith("__reactProps$"))?.[1] ?? {}) as Props; }
  /** Of a select. */
  get options(): Node[] { return this.all().filter((n) => n.tagName === "OPTION"); }
  all(): Node[] { return [this, ...this.childNodes.flatMap((n) => n.all())]; }
}
const textNode = (text: string, doc: unknown) => Object.assign(new Node("#text", doc), { nodeType: 3, data: text });

const store = () => {
  const items = new Map<string, string>();
  return { items, getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) };
};

/** What the server has of the project; a test changes it as a colleague, or a turn, would. */
export type Project = { markdown: string; changedAt: string; messages: StudioMessage[]; files: Record<string, string>; published: boolean; expired?: boolean; /** The content changed since. */ outdated?: boolean; versionId: string | null; versions: VersionRow[]; data: object; money: Money | null; currentVersion: number | null; access?: typeof ACCESS; lock?: { state: "free" | "mine" | "held"; name?: string; elapsedMs?: number; token?: string; versionId: string | null; changedAt?: string } };
type Said = { event: string; data: unknown };
/** The chat route's answer to one request: an error status, or the events of its stream. Never: the request is on its way. */
export type Answer = { status: number; body?: unknown } | { events: Said[] } | "never" | "no connection";

/** What the person may do with the project. A test may give them less. */
export const ACCESS = { level: "manage", docDefaults: { watermark: false, download: "download", addCollaborators: "manage" }, space: null };

/** A browser tab at a project's address. `storage`: whether this browser lets a page keep anything. `screen`: another part of the site, read again at every reload, in place of the studio. */
export async function openTab(kind: Kind, has: Partial<Project> = {}, { search = "", lang = "en" as Lang, me = "u1", storage = true, screen = null as (() => Promise<ReactNode>) | null } = {}) {
  const project: Project = { markdown: "", changedAt: "2026-12-23T00:00:00.000Z", messages: [], files: {}, published: false, versionId: null, versions: [], data: { values: {}, charts: {} }, money: null, currentVersion: null, ...has };
  const session = store(), local = store();
  const path = `/${kind === "slides" ? "slides" : "pages"}/d1`;
  const asked: string[] = [], alerts: string[] = [], requests: Record<string, unknown>[] = [], answers: (Answer | (() => Promise<Answer>))[] = [], replies: boolean[] = [], uploads: { done: () => void; fail: () => void }[] = [];
  const listeners = new Map<string, Set<Handler>>();
  const doc = Object.assign(new Node("#document", null), { nodeType: 9, activeElement: null, hidden: false, cookie: "", documentElement: Object.assign(new Node("HTML", null), { lang: "" }) });
  /** What leaves the studio with the slides as the server has them: a window, a file, the page read again. `out` hears of each as it happens. */
  const outs = { out: (() => {}) as (what: string) => void, windows: [] as { url: string; closed: boolean }[] };
  const link = () => { const a: Node & { href?: string } = new Node("A", doc); return Object.assign(a, { click: () => outs.out(a.href!) }); };
  Object.assign(doc, { body: new Node("BODY", doc), createElement: (t: string) => (t === "a" ? link() : new Node(t.toUpperCase(), doc)), createElementNS: (_: string, t: string) => new Node(t, doc), createTextNode: (t: string) => textNode(t, doc), createComment: (t: string) => textNode(t, doc) });
  /** Entries of the tab's history, each with the address the server last answered for it. */
  const entries = [{ search, read: search }];
  let at = 0, draw = () => {}, reads = 0;
  const go = (next: string) => { entries[at] = { ...entries[at], search: next }; draw(); };
  const searchOf = (href: string) => new URL(href, `http://localhost:3000${path}`).search;
  const location = { get search() { return entries[at].search; }, get href() { return `http://localhost:3000${path}${entries[at].search}`; }, pathname: path, hash: "", reload() { throw new Error("the whole page was loaded again"); } };
  const history = { get length() { return entries.length; }, state: null, replaceState: (_: unknown, __: string, href?: string) => { if (href !== undefined) go(searchOf(href)); } };
  const denied = () => { throw new DOMException("denied", "SecurityError"); };
  const globals: Record<string, unknown> = {
    IS_REACT_ACT_ENVIRONMENT: true, document: doc, location, history,
    ResizeObserver: class { observe() {} disconnect() {} }, IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
    // everything a page's window shares with this process, such as timers and encodeURIComponent, is found further up
    window: Object.assign(Object.create(globalThis), { document: doc, location, history, innerWidth: 1366, HTMLIFrameElement: class {},
      addEventListener: (type: string, f: Handler) => void listeners.set(type, (listeners.get(type) ?? new Set()).add(f)), removeEventListener: (type: string, f: Handler) => void listeners.get(type)?.delete(f), dispatchEvent: (e: Event) => { [...(listeners.get(e.type) ?? [])].forEach((f) => f(e)); return true; }, getSelection: () => null,
      open: (url: string) => { const win = { url, closed: false }, go = (to: string) => { win.url = to; outs.out(to); }; outs.windows.push(win); if (url) outs.out(url); return { location: { replace: go }, close: () => { win.closed = true; } }; },
      confirm: (q: string) => { asked.push(q); return replies.shift() ?? false; }, alert: (a: string) => void alerts.push(a) }),
    fetch: async (url: string, init?: RequestInit) => {
      if (url.endsWith("/lock") && init?.method === "DELETE") {
        if (project.lock?.state === "held") return Response.json({ error: { code: "turn.stopOther" } }, { status: 403 });
        const body = init.body ? (JSON.parse(init.body as string) as { token?: string }) : {};
        if (!body.token) return Response.json({ error: "bad request" }, { status: 400 });
        if (project.lock?.state === "mine" && project.lock.token && project.lock.token !== body.token) {
          return Response.json({ stopped: false, versionId: project.versionId, changedAt: project.changedAt, message: null });
        }
        const last = project.messages.at(-1);
        const removed = last?.role === "user" ? project.messages.pop()! : null;
        project.lock = { state: "free", versionId: project.versionId };
        return Response.json({
          stopped: true,
          versionId: project.versionId,
          changedAt: project.changedAt,
          message: removed ? { content: removed.content, attachments: removed.attachments.map((a) => a.id), files: removed.attachments, slideIndex: removed.slideIndex } : null,
        });
      }
      if (url.endsWith("/lock") || url.includes("/lock?")) {
        const base = project.lock ?? { state: "free", versionId: project.versionId };
        const qMsgId = new URL(url, "http://localhost:3000").searchParams.get("messageId");
        if (qMsgId && base.state !== "mine") {
          const idx = project.messages.findIndex((m) => m.id === qMsgId);
          const turnStatus = idx === -1 ? "stopped" : project.messages.slice(idx + 1).some((m) => m.role === "assistant") ? "saved" : "failed";
          return Response.json({ ...base, turnStatus });
        }
        return Response.json(base);
      }
      if (url === "/api/uploads") { await new Promise<void>((done, no) => uploads.push({ done, fail: () => no(new TypeError("Load failed")) })); return Response.json({ key: JSON.parse(init!.body as string).name, url: "put", method: "PUT", headers: {} }); }
      if (url === "put") return new Response(null);
      if (url.endsWith("/files")) {
        const { key: name } = JSON.parse(init!.body as string) as { key: string };
        project.files = { ...project.files, [`f-${name}`]: name };
        return Response.json({ fileId: `f-${name}`, name, status: "ready" });
      }
      if (url.endsWith("/pdf")) { outs.out(url); return Response.json({}, { status: 500 }); }
      if (!url.endsWith("/chat")) throw new Error(`the studio asked for ${url}`);
      outs.out(url);
      requests.push(JSON.parse(init!.body as string));
      const next = answers.shift() ?? "never", answer = typeof next === "function" ? await next() : next;
      if (answer === "never") return new Promise((_, no) => init!.signal!.addEventListener("abort", () => no(new DOMException("aborted", "AbortError"))));
      if (answer === "no connection") throw new TypeError("Failed to fetch");
      if ("status" in answer) return Response.json(answer.body ?? {}, { status: answer.status });
      return new Response(answer.events.map((e) => `event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`).join(""));
    },
  };
  Object.assign(doc, { defaultView: globals.window });
  globals.self = globals.window;
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  for (const [name, kept] of [["sessionStorage", session], ["localStorage", local]] as const) Object.defineProperty(globalThis, name, { configurable: true, get: storage ? () => kept : name === "sessionStorage" ? denied : () => store() });

  const router = {
    push: (href: string) => { entries.splice(at + 1); entries.push({ search: searchOf(href), read: searchOf(href) }); at++; draw(); }, replace: (href: string) => { entries[at] = { search: searchOf(href), read: searchOf(href) }; draw(); },
    refresh: () => { outs.out("refresh"); reads++; entries[at] = { ...entries[at], read: entries[at].search }; draw(); }, prefetch() {}, back() {}, forward() {},
  };
  let props: Record<string, unknown> = {}, propsOf = "";
  /** The page as the server answers it now; only another answer makes new props. */
  const answered = () => {
    const key = `${reads} ${at} ${entries[at].read}`;
    if (key === propsOf) return props;
    propsOf = key;
    const access = project.access ?? ACCESS;
    const canEdit = ["edit", "manage"].includes(access.level);
    const common = { messages: [...project.messages], files: { ...project.files }, internal: {}, me, money: project.money, access, watermark: null, liveVersion: project.published && !project.expired ? 1 : null, initialQuery: Object.fromEntries(new URLSearchParams(entries[at].read)) };
    props = kind === "slides"
      ? { ...common, deck: { id: "d1", space: "s", title: "报价", theme: "vault", lang: "zh-CN", period: "", departmentId: "dep", department: "", owner: "", submitted: false, customerName: "", customerCountry: "" },
        markdown: project.markdown, mark: markOf(project.markdown), changedAt: project.changedAt, themeCss: "", data: project.data, images: {}, people: {}, brand: {}, versions: project.versions, currentVersion: project.currentVersion,
        publication: project.published && canEdit ? { url: "https://allpage.example/p/abc", version: 1, outdated: !!project.outdated } : null, lock: project.lock ?? { state: "free", versionId: null }, slots: canEdit ? { publish: "PUBLISH FORM", analytics: "READERS", languages: "LANGUAGES" } : null, error: null }
      : { ...common, deck: { id: "d1", space: "s", title: "报价", departmentId: null, department: "", owner: "" }, versions: [], published: project.published && canEdit ? { url: "https://allpage.example/p/abc", version: 1, outdated: !!project.outdated } : null,
        lock: project.lock ?? { state: "free", versionId: project.versionId }, slots: canEdit ? { publish: "PUBLISH FORM", analytics: "READERS", answers: "ANSWERS" } : null };
    return props;
  };
  const client = await import("react-dom/client");
  let shown: ReactNode = null, body!: Node, root: ReturnType<typeof client.createRoot> | null = null;
  const Studio = (kind === "slides" ? SlidesStudio : PageStudio) as ComponentType<Record<string, unknown>>;
  draw = () => root?.render(createElement(AppRouterContext.Provider, { value: router as never }, createElement(SearchParamsContext.Provider, { value: new URLSearchParams(entries[at].search) as never },
    createElement(I18nProvider as ComponentType<{ lang: Lang; timeZone: string }>, { lang, timeZone: "UTC" }, shown ?? createElement(Studio, answered())))));
  const settle = () => new Promise((r) => setTimeout(r, 15));
  // the second one is for what the effects of the first started
  const does = async (what: () => unknown) => { await act(async () => { await what(); }); await act(async () => { await settle(); }); };
  const mount = async () => { shown = await screen?.(); await does(() => { body = new Node("DIV", doc); root = client.createRoot(body as unknown as Element); draw(); }); };
  const leave = () => does(() => { root?.unmount(); root = null; });
  after(leave);
  await mount();

  const find = (what: string, is: (n: Node) => boolean) => { const n = body.all().find(is); if (!n) throw new Error(`${what} is not on the screen`); return n; };
  const named = (n: Node) => String(n.props["aria-label"] ?? n.textContent);
  const button = (name: string) => find(`the button "${name}"`, (n) => n.tagName === "BUTTON" && named(n) === name && !!n.props.onClick);
  const control = (name: string) => find(`"${name}"`, (n) => (n.tagName === "BUTTON" || n.tagName === "A") && named(n) === name);
  const event = (n: Node) => ({ target: n, currentTarget: n, preventDefault() {}, stopPropagation() {}, nativeEvent: {} });
  /** The text panel's box is named after the slide in it. */
  const isSlide = (n: Node) => /^(第 \d+ 页|Slide \d+)$/.test(String(n.props["aria-label"]));
  const box = () => find("the box", (n) => n.tagName === "TEXTAREA" && !isSlide(n));
  return {
    project, outs, asked, alerts, requests, answers, replies, session, local, router, does, button,
    /** How often the server read the page again. */
    reads: () => reads, entries: () => entries.length, search: () => entries[at].search,
    scrolled: () => [...brought], text: () => body.textContent, box: () => box().props.value as string,
    title: (name: string) => button(name).props.title, disabled: (name: string) => !!button(name).props.disabled, attr: (name: string, prop: string) => button(name).props[prop],
    /** What a screen reader is told as it happens. */
    said: () => find("the live region", (n) => n.tagName === "P" && n.props.role === "status" && n.props.className === "sr-only").textContent,
    /** The slide the page list marks, by its title; `pick` chooses one there. */
    picked: () => body.all().find((n) => n.tagName === "BUTTON" && n.props["aria-current"] === "true")?.props.title,
    pick: (title: string) => does(() => find(`the slide "${title}"`, (n) => n.tagName === "BUTTON" && n.props.title === title && !!n.props.onClick).props.onClick!({})),
    type: (value: string) => does(() => box().props.onChange!({ ...event(box()), target: { value } })),
    send: () => does(() => find("the form", (n) => n.tagName === "FORM" && n.all().includes(box())).props.onSubmit!(event(box()))),
    /** The pictures in a button, and whether each is kept from people who hear the page. */
    icons: (name: string) => button(name).all().filter((n) => n.tagName === "svg").map((n) => ({ icon: /lucide-([a-z-]+)/.exec(String(n.getAttribute("class")))?.[1], hidden: n.getAttribute("aria-hidden") === "true" })),
    press: (name: string) => does(() => { const b = button(name); if (!b.props.disabled) b.props.onClick!(event(b)); }),
    /** Presses a button of the window that is open: the bar above may have one of the same name. */
    pressInWindow: (name: string) => does(() => { const b = find("a window", (n) => n.tagName === "DIALOG" && n.open).all().find((n) => n.tagName === "BUTTON" && named(n) === name); if (!b) throw new Error(`the window has no button "${name}"`); b.props.onClick!(event(b)); }),
    attach: (name: string) => does(() => { const i = find("the file field", (n) => n.tagName === "INPUT" && n.props.type === "file"); i.props.onChange!({ target: { files: [new File(["x"], name)], value: "" } }); }),
    uploaded: () => does(() => uploads.shift()!.done()),
    uploadFails: () => does(() => uploads.shift()!.fail()),
    /** The page is told that it is being left, by a reload too. Firefox and Safari then break off what is on its way, and it still runs. Returns whether the browser asks first. */
    leaving: async () => { let asks = false; await does(() => listeners.get("beforeunload")?.forEach((f) => f({ preventDefault() { asks = true; } }))); return asks; },
    /** A field of a panel, by what it is called. */
    field: (name: string) => find(`the field "${name}"`, (n) => n.tagName === "INPUT" && n.props["aria-label"] === name),
    /** The title of the window that is open, or null. */
    window: () => { const d = body.all().find((n) => n.tagName === "DIALOG" && n.open); return d ? d.all().find((n) => n.tagName === "H2")!.textContent : null; },
    /** Whether the button that sends can be pressed. */
    canSend: () => !find("the send button", (n) => n.tagName === "BUTTON" && n.props.type === "submit").props.disabled,
    /** What the box is described by, for people who hear the page; null when nothing is. */
    boxNote: () => { const id = box().props["aria-describedby"]; return id ? find(`#${id}`, (n) => n.props.id === id).textContent : null; },
    /** Whether what is typed next goes into the box. */
    inBox: () => doc.activeElement === box(),
    closeWindow: () => does(() => { const d = find("a window", (n) => n.tagName === "DIALOG" && n.open); const x = d.all().find((n) => n.tagName === "BUTTON")!; x.props.onClick!(event(x)); }),
    /** Loads the whole page again. */
    reload: async (as?: string) => { await leave(); if (as) me = as; reads++; entries[at] = { ...entries[at], read: entries[at].search }; await mount(); },
    /** The text panel's box, and what React gave it. */
    slideBox: () => find("the slides' text", (n) => n.tagName === "TEXTAREA" && isSlide(n)),
    /** The buttons and notices over the preview, from the top down. */
    overPreview: () => find("the middle of the studio", (n) => n.tagName === "MAIN").all().filter((n) => n.tagName === "BUTTON" || / note(-warn)? /.test(` ${String(n.props.className ?? "")} `)).map(named),
    /** What the preview is given: the slide to show, and for edits the text and what an edit made in it calls. It is a frame, and nothing is laid out here. */
    preview: () => {
      const group = find("the preview", (n) => n.props["aria-label"] === (lang === "en" ? "Preview mode" : "预览模式"));
      type Edit = { source: string; labels?: object; reveal?: { source: string; slide: number; offset: number } | null; onSource: (md: string, kind: string, before: string) => void; undo: () => boolean; redo: () => boolean };
      type Fiber = { memoizedProps: { edit?: Edit; current?: number } | null; return: Fiber | null; child: Fiber | null; sibling: Fiber | null; stateNode: { current: Fiber } };
      let top = Object.entries(group).find(([k]) => k.startsWith("__reactFiber$"))![1] as Fiber;
      while (top.return) top = top.return;
      // the labels come with what the preview itself is given
      const look = (f: Fiber | null): Fiber["memoizedProps"] | undefined => f ? (f.memoizedProps?.edit?.labels && f.memoizedProps) || (look(f.child) ?? look(f.sibling)) : undefined;
      const given = look(top.stateNode.current);
      if (!given) throw new Error("nothing can be edited in the preview");
      return { ...given.edit!, current: given.current };
    },
    /** The frames of the preview, in the order they stand in: what React gave each, and what listens to it. Nothing is loaded in them. */
    frames: () => body.all().filter((n) => n.tagName === "IFRAME"),
    /** Chooses how the preview shows the slides. */
    view: (name: string) => does(() => find(`the view "${name}"`, (n) => n.tagName === "BUTTON" && n.props["aria-pressed"] !== undefined && named(n) === name).props.onClick!({})),
    /** Whether the studio says that the text is saved, and what it says instead. */
    state: () => body.all().find((n) => n.tagName === "SPAN" && n.props.role === "status")?.textContent ?? "",
    /** A key pressed outside every field. */
    key: (event: object) => does(() => [...(listeners.get("keydown") ?? [])].forEach((f) => f({ altKey: false, shiftKey: false, preventDefault() {}, target: { closest: () => null }, ...event }))),
    /** The button or link of that name, and the classes of what it stands in, from the inside out. */
    element: (name: string) => control(name),
    withClass: (name: string) => body.all().filter((n) => String(n.props.className ?? "").split(" ").includes(name)),
    around: (name: string) => { const all: string[] = []; for (let n = control(name).parentNode; n; n = n.parentNode) all.push(String(n.props.className ?? "")); return all; },
    focus: (n: Node | null) => { doc.activeElement = n as never; },
    leave,
    /** Comes back to the entry with the Back button: the router shows the page it kept for it. */
    comeBack: mount,
    back: () => does(() => { at--; draw(); }),
  };
}
export type Tab = Awaited<ReturnType<typeof openTab>>;
