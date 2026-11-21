"use client";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { protectHtml } from "@/lib/reports/sharing";

type Runtime = { go: (n: number) => void; mode: string };

/**
 * Live preview of a built deck in an iframe, as a phone article ("read") or a 16:9 slide ("present").
 * With `current`, the preview shows that slide (0-based) and keeps it across reloads; with `onSlideClick`,
 * clicking a slide reports its index instead of advancing the deck.
 * `variant="plain"` fills its container with a bare thin-line frame (studio canvas); "admin" is the fixed-height editor frame.
 * `single` (present mode) shows only the current slide: no deck chrome, steps fully shown, no keyboard, click or swipe navigation.
 * `viewOnly` blocks selecting, copying, the context menu and printing inside the iframe.
 */
export function DeckPreview({ html, mode, onSlideClick, current, variant = "admin", viewOnly = false, single = false }: {
  html: string;
  mode: "read" | "present";
  onSlideClick?: (index: number) => void;
  current?: number;
  variant?: "admin" | "plain";
  viewOnly?: boolean;
  single?: boolean;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const click = useRef(onSlideClick);
  const shown = useRef(current);
  const pinned = single && mode === "present";
  const pin = useRef(pinned);
  useEffect(() => { click.current = onSlideClick; shown.current = current; pin.current = pinned; });

  const src = useMemo(() => {
    // pin the mode: the iframe may be measured before it reaches its final size
    const doc = protectHtml(html, { viewOnly, watermark: null }).replace("</head>", `<meta name="webdeck:mode" content="${mode}"><base target="_blank"></head>`);
    const noHistory = (s: string) => s.replace("</head>", '<script>history.replaceState=function(){};</script></head>');
    const out = mode === "read" ? noHistory(doc) : noHistory(doc.replace("<main", '<script>location.hash="";</script><main'));
    return pinned ? out.replace("</head>", `${SINGLE}</head>`) : out;
  }, [html, mode, viewOnly, pinned]);

  // Brings the given slide into view inside the iframe (present: switch slide; read: scroll to its frame).
  const show = useCallback((index: number | undefined) => {
    const win = frame.current?.contentWindow as (Window & { webdeck?: Runtime }) | null | undefined;
    if (index === undefined || !win?.webdeck) return;
    if (win.webdeck.mode === "present") win.webdeck.go(index + 1);
    else win.document.getElementById(`slide-${index + 1}`)?.scrollIntoView({ block: "start" });
  }, []);

  useEffect(() => { show(current); }, [current, show]);

  const onLoad = () => {
    const win = frame.current?.contentWindow;
    if (!win) return;
    show(shown.current);
    win.document.addEventListener("click", (e) => {
      if (!click.current && !pin.current) return;
      const target = e.target as Element | null;
      if (target?.closest("a,button,input,textarea,select")) return;
      const section = target?.closest("section.slide");
      if (!section) return;
      e.stopPropagation();
      click.current?.(Number(section.getAttribute("data-index")) - 1);
    }, true);
  };

  if (variant === "plain") {
    return mode === "read" ? (
      <iframe ref={frame} title="preview" srcDoc={src} onLoad={onLoad} className="h-full w-[390px] max-w-full border border-line bg-white" />
    ) : (
      // a size container, so the frame can be the largest 16:9 box that fits both ways
      <div className="flex h-full w-full items-center justify-center [container-type:size]">
        <iframe ref={frame} title="preview" srcDoc={src} onLoad={onLoad} className="aspect-video w-[min(100cqw,calc(100cqh*16/9))] border border-line bg-white" />
      </div>
    );
  }
  return mode === "read" ? (
    <iframe ref={frame} title="preview" srcDoc={src} onLoad={onLoad} className="h-[70vh] w-[390px] max-w-full rounded-[18px] border border-line bg-white" />
  ) : (
    <iframe ref={frame} title="preview" srcDoc={src} onLoad={onLoad} className="aspect-video w-full self-center rounded-[6px] border border-line bg-white" />
  );
}

// Capture listeners on window fire before the runtime's key handler (document) and swipe handlers (the deck).
const SINGLE =
  "<style>.wd-progress,.wd-counter,.wd-notes-panel{display:none!important}.wd-step{opacity:1!important;transform:none!important}</style>" +
  '<script>window.addEventListener("keydown",function(e){if(!e.metaKey&&!e.ctrlKey&&!e.altKey)e.stopImmediatePropagation()},true);' +
  '["touchstart","touchend"].forEach(function(t){window.addEventListener(t,function(e){e.stopPropagation()},{capture:true,passive:true})});</script>';
