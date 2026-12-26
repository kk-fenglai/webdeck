"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { newNonce, sealSlides } from "@/lib/slides/seal";
import { protectHtml } from "@/lib/slides/sharing";
import { ContentFrame } from "@/components/content-frame";
import { attachEditing, type Editing } from "@/components/deck-editing";

/** Editing the deck's text in place. `html` must be an editable build of `source`. */
export type PreviewEdit = {
  source: string;
  onSource: Editing["emit"];
  /** True while nothing may be edited (AI at work). */
  locked: boolean;
  /** Where undo or redo changed `source`: the page built from it shows that place, once. */
  reveal?: { source: string; slide: number; offset: number } | null;
} & Pick<Editing, "undo" | "redo" | "save" | "data" | "labels">;

/** What the runtime says of a slide (1-based) that does not fit when presented: the first thing below its foot, and the text cut off at its sides. */
export type Unfit = { slide: number; below: { what: "line" | "picture" | "chart"; text?: string } | null; wide: string | null };

type Runtime = { go: (n: number) => void; index: number; total: number; mode: string; unfit: () => Unfit[] };
type Deck = Window & { webdeck?: Runtime };

// The web form is laid out at a desktop width and scaled down to the canvas, so the author sees what a reader sees on a computer.
const WEB_WIDTH = 1280;
// Laying every slide out again takes a moment, so it waits until nothing has changed for this long.
const FIT_MS = 700;

/**
 * Live preview of a built deck in an iframe that runs no script but Allpage's own, as the scrolling web page ("web") or a 16:9 slide ("present").
 * With `current`, the preview shows that slide (0-based); with `onSlideClick`, clicking a slide reports its index
 * instead of advancing the deck. Scrolling the web page never changes `current`.
 * A rebuilt `html` reloads the iframe and puts it back where it was, without replaying the entrance of what is in view.
 * The preview fills its container with a bare thin-line frame (the studio canvas).
 * `single` is for a host with its own mode switch: no present button and no runtime shortcuts; in present mode also
 * only the current slide: no deck chrome, steps fully shown, no click navigation, and a sideways swipe reports the slide
 * next to it to `onSlideClick`.
 * `viewOnly` blocks selecting, copying, the context menu and printing inside the iframe.
 * With `edit`, text is edited where it stands. The page then already shows what was typed, so the `html` rebuilt from
 * that edit does not reload it.
 * `onFit` hears which slides do not fit, each time the page has changed and come to rest. A new `visit` shows `current`
 * again, wherever the page has been scrolled to.
 */
export function DeckPreview({ html, mode, onSlideClick, current, viewOnly = false, single = false, edit, onFit, visit }: {
  html: string;
  mode: "web" | "present";
  onSlideClick?: (index: number) => void;
  current?: number;
  viewOnly?: boolean;
  single?: boolean;
  edit?: PreviewEdit;
  onFit?: (slides: Unfit[]) => void;
  visit?: number;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const click = useRef(onSlideClick);
  const shown = useRef(current);
  const pinned = single && mode === "present";
  const pin = useRef(pinned);
  const revealed = useRef<PreviewEdit["reveal"]>(null);
  // Where the web page is scrolled to: the runtime's current section and how far past its top edge.
  const place = useRef<{ index: number; offset: number } | null>(null);
  // A page the author picked by clicking it in the preview is already where they are looking; scrolling to its top would yank the page.
  const picked = useRef<number | null>(null);
  const [first] = useState(html);
  // What the iframe was loaded from, and the source its page shows now that edits were made in it.
  const [loaded, setLoaded] = useState({ html, mode });
  const [live, setLive] = useState(edit?.source);
  // Each new `html` is judged once: the build of an edit made in the page is only taken note of. A new build of the same
  // source is something else, such as a number changed in the data panel, which the page does not show yet.
  const [seen, setSeen] = useState({ html, source: edit?.source });
  if (seen.html !== html || loaded.mode !== mode) {
    setSeen({ html, source: edit?.source });
    if (loaded.mode !== mode || !(edit && edit.source === live && edit.source !== seen.source)) {
      setLoaded({ html, mode });
      setLive(edit?.source);
    }
  }
  const rebuilt = loaded.html !== first;
  const editing = useRef(edit);
  const built = useRef(live);
  useEffect(() => { click.current = onSlideClick; shown.current = current; pin.current = pinned; editing.current = edit; built.current = live; });

  const src = useMemo(() => {
    // pin the mode: the iframe may be measured before it reaches its final size
    const doc = protectHtml(loaded.html, { viewOnly, watermark: null }).replace("</head>", `<meta name="webdeck:mode" content="${loaded.mode}"><base target="_blank"><script>history.replaceState=function(){};</script>${BOOTED}</head>`);
    // sealed last: the scripts added here are among those that may run
    if (loaded.mode === "web") return sealSlides(doc.replace("</head>", `${single ? WEB_SINGLE : ""}${rebuilt ? STILL : ""}</head>`), newNonce());
    const out = doc.replace("<main", '<script>location.hash="";</script><main');
    return sealSlides(pinned ? out.replace("</head>", `${SINGLE}</head>`) : out, newNonce());
  }, [loaded, viewOnly, pinned, single, rebuilt]);

  const fit = useRef(onFit);
  const resting = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => { fit.current = onFit; });
  const askFit = useCallback(() => {
    clearTimeout(resting.current);
    resting.current = setTimeout(() => {
      const runtime = (frame.current?.contentWindow as Deck | null | undefined)?.webdeck;
      if (runtime) fit.current?.(runtime.unfit());
    }, FIT_MS);
  }, []);
  const wanted = !!onFit;
  useEffect(() => { if (wanted) askFit(); }, [html, mode, wanted, askFit]);
  useEffect(() => () => clearTimeout(resting.current), []);

  const show = useCallback((index: number | undefined) => {
    const win = frame.current?.contentWindow as Deck | null | undefined;
    if (index !== undefined) win?.webdeck?.go(index + 1);
  }, []);

  useEffect(() => {
    const inView = picked.current === current;
    picked.current = null;
    if (!inView) show(current);
  }, [current, visit, show]);

  // After text was edited in the page, Firefox can leave the keys there on the first click into a field outside it.
  // Only a click on a field that takes text counts: a button, a drag or a word being composed leaves the page as it is.
  useEffect(() => {
    const take = (e: MouseEvent) => {
      const field = e.target as HTMLElement;
      if (frame.current && document.activeElement === frame.current && field.matches("input:read-write,textarea:read-write")) field.focus();
    };
    document.addEventListener("click", take);
    return () => document.removeEventListener("click", take);
  }, []);

  // Coming back from present mode, the selected page wins over where the web page was left.
  useEffect(() => { if (shown.current !== undefined) place.current = null; }, [mode]);

  // Runs inside the runtime's own boot, so the page is back in place before it can be painted anywhere else.
  const onBoot = useCallback((el: HTMLIFrameElement) => {
    const win = el.contentWindow as Deck | null;
    if (!win?.webdeck) return;
    const doc = win.document;
    if (editing.current && built.current !== undefined) {
      attachEditing(win, {
        md: built.current,
        enabled: () => !!editing.current && !editing.current.locked,
        emit: (md, kind) => { setLive(md); editing.current?.onSource(md, kind); },
        undo: () => editing.current?.undo() ?? false,
        redo: () => editing.current?.redo() ?? false,
        save: () => editing.current?.save(),
        data: () => editing.current?.data?.(),
        labels: editing.current.labels,
      });
    }
    const web = win.webdeck.mode === "web";
    const at = web && place.current ? doc.getElementById(`slide-${place.current.index + 1}`) : null;
    if (at && place.current) win.scrollTo({ top: win.scrollY + at.getBoundingClientRect().top + place.current.offset, behavior: "instant" });
    else show(shown.current);
    const reveal = editing.current?.reveal;
    if (reveal && reveal !== revealed.current && reveal.source === built.current) {
      revealed.current = reveal;
      if (web) bringIntoView(win, reveal);
    }
    // two frames: the runtime reveals the sections in view on the first one, still without motion
    win.requestAnimationFrame(() => win.requestAnimationFrame(() => doc.documentElement.classList.remove("wd-still")));
    if (web) {
      win.addEventListener("scroll", () => {
        const index = (win.webdeck?.index ?? 1) - 1;
        const top = doc.getElementById(`slide-${index + 1}`)?.getBoundingClientRect().top;
        if (top !== undefined) place.current = { index, offset: -top };
      }, { passive: true });
    }
    // a picture or a font that arrives later changes how much there is
    askFit();
    doc.addEventListener("load", askFit, true);
    doc.fonts.addEventListener("loadingdone", askFit);
    if (pin.current) {
      onSwipe(win, (by) => {
        const to = win.webdeck!.index + by;
        if (to >= 1 && to <= win.webdeck!.total) click.current?.(to - 1);
      });
    }
    doc.addEventListener("click", (e) => {
      if (!click.current && !pin.current) return;
      const target = e.target as Element | null;
      if (target?.closest("a,button,input,textarea,select") && !target.closest("[contenteditable]")) return;
      const section = target?.closest("section.slide");
      if (!section) return;
      e.stopPropagation();
      const index = Number(section.getAttribute("data-index")) - 1;
      if (click.current && index !== shown.current) picked.current = index;
      click.current?.(index);
    }, true);
  }, [show, askFit]);

  const attach = useCallback((el: HTMLIFrameElement | null) => {
    frame.current = el;
    if (!el) return;
    const on = () => onBoot(el);
    el.addEventListener(BOOT_EVENT, on);
    return () => { el.removeEventListener(BOOT_EVENT, on); frame.current = null; };
  }, [onBoot]);

  return mode === "web" ? (
    <Scaled>
      {(style) => <ContentFrame ref={attach} title="preview" srcDoc={src} className="absolute left-0 top-0 origin-top-left border-0" style={style} />}
    </Scaled>
  ) : (
    // a size container, so the frame can be the largest 16:9 box that fits both ways
    <div className="flex h-full w-full items-center justify-center [container-type:size]">
      <ContentFrame ref={attach} title="preview" srcDoc={src} className="aspect-video w-[min(100cqw,calc(100cqh*16/9))] border border-line bg-white" />
    </div>
  );
}

/** Calls `turn` with 1 for one finger swiped to the left and -1 to the right. SINGLE keeps touches from the slides only, not from other listeners on `win`. */
function onSwipe(win: Window, turn: (by: 1 | -1) => void) {
  let from: { x: number; y: number } | null = null;
  const passive = { capture: true, passive: true };
  win.addEventListener("touchstart", (e) => {
    const { clientX: x, clientY: y } = e.touches[0];
    // a finger in the text being edited moves the caret, and one on a zoomed page moves the page
    const busy = (e.target as Element).closest("[contenteditable]:focus") || (window.visualViewport?.scale ?? 1) > 1.01;
    from = e.touches.length === 1 && !busy ? { x, y } : null;
  }, passive);
  win.addEventListener("touchend", (e) => {
    if (!from) return;
    const dx = e.changedTouches[0].clientX - from.x, dy = e.changedTouches[0].clientY - from.y;
    from = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) turn(dx < 0 ? 1 : -1);
  }, passive);
}

/** Scrolls to the block at `offset` of the source, or to what stands before it when it is gone, unless it is in view. */
function bringIntoView(win: Window, { slide, offset }: { slide: number; offset: number }) {
  const section = win.document.getElementById(`slide-${slide + 1}`);
  const blocks = Array.from(section?.querySelectorAll<HTMLElement>("[data-wd-at]") ?? []);
  const el = blocks.findLast((b) => Number(b.dataset.wdAt!.split(":")[0]) <= offset) ?? section;
  const box = el?.getBoundingClientRect();
  if (!box || (box.top >= 0 && box.bottom <= win.innerHeight)) return;
  el!.scrollIntoView({ block: box.height > win.innerHeight ? "start" : "center", behavior: "instant" });
}

/** Fills its container with a child laid out at least `WEB_WIDTH` wide and scaled down to fit; the child's height is one container-full. */
function Scaled({ children }: { children: (style: CSSProperties) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // fires once on observe, before the first paint
    const observer = new ResizeObserver(() => setSize({ width: el.clientWidth, height: el.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const scale = size ? Math.min(1, size.width / WEB_WIDTH) : 1;
  return (
    <div ref={box} className="relative h-full w-full overflow-hidden border border-line bg-white">
      {size && size.width > 0 && children({ width: size.width / scale, height: size.height / scale, transform: `scale(${scale})` })}
    </div>
  );
}

// Capture listeners on window fire before the runtime's key handler (document) and swipe handlers (the deck). The runtime
// would first go through the steps of a slide, which are all shown here, and the host would not know: onSwipe tells it.
const NO_KEYS = '<script>window.addEventListener("keydown",function(e){if(!e.metaKey&&!e.ctrlKey&&!e.altKey)e.stopImmediatePropagation()},true);</script>';
const SINGLE =
  "<style>.wd-progress,.wd-counter,.wd-notes-panel{display:none!important}.wd-step{opacity:1!important;transform:none!important}</style>" + NO_KEYS +
  '<script>["touchstart","touchend"].forEach(function(t){window.addEventListener(t,function(e){e.stopPropagation()},{capture:true,passive:true})});</script>';
const WEB_SINGLE = "<style>.wd-counter{display:none!important}</style>" + NO_KEYS;
// Passes the runtime's ready event up to the iframe element. The load event comes later: after images, and after frames
// the browser may paint in between.
const BOOT_EVENT = "webdeck:boot";
const BOOTED = `<script>addEventListener("webdeck:ready",function(){frameElement&&frameElement.dispatchEvent(new Event("${BOOT_EVENT}"))})</script>`;
// The runtime skips entrance motion while <html> has this class; the host takes it off once the page is back in place.
const STILL = '<script>document.documentElement.classList.add("wd-still")</script>';
