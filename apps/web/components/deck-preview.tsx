"use client";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { protectHtml } from "@/lib/reports/sharing";

type Runtime = { go: (n: number) => void; mode: string };

/**
 * Live preview of a built deck in an iframe, as a phone article ("read") or a 16:9 slide ("present").
 * With `current`, the preview shows that slide (0-based) and keeps it across reloads; with `onSlideClick`,
 * clicking a slide reports its index instead of advancing the deck.
 * `variant="plain"` drops the rounded, shadowed admin frame (used by the black-and-white report studio).
 * `viewOnly` blocks selecting, copying, the context menu and printing inside the iframe.
 */
export function DeckPreview({ html, mode, onSlideClick, current, variant = "admin", viewOnly = false }: {
  html: string;
  mode: "read" | "present";
  onSlideClick?: (index: number) => void;
  current?: number;
  variant?: "admin" | "plain";
  viewOnly?: boolean;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const click = useRef(onSlideClick);
  const shown = useRef(current);
  useEffect(() => { click.current = onSlideClick; shown.current = current; });

  const src = useMemo(() => {
    // pin the mode: the iframe may be measured before it reaches its final size
    const doc = protectHtml(html, { viewOnly, watermark: null }).replace("</head>", `<meta name="webdeck:mode" content="${mode}"><base target="_blank"></head>`);
    const noHistory = (s: string) => s.replace("</head>", '<script>history.replaceState=function(){};</script></head>');
    return mode === "read" ? noHistory(doc) : noHistory(doc.replace("<main", '<script>location.hash="";</script><main'));
  }, [html, mode, viewOnly]);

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
      if (!click.current) return;
      const target = e.target as Element | null;
      if (target?.closest("a,button,input,textarea,select")) return;
      const section = target?.closest("section.slide");
      if (!section) return;
      e.stopPropagation();
      click.current(Number(section.getAttribute("data-index")) - 1);
    }, true);
  };

  const plain = variant === "plain";
  return mode === "read" ? (
    <iframe ref={frame} title="preview" srcDoc={src} onLoad={onLoad}
      className={plain ? "h-full w-[390px] max-w-full border border-black bg-white" : "h-[70vh] w-[390px] max-w-full rounded-[18px] border border-line bg-card shadow-xl"} />
  ) : (
    <iframe ref={frame} title="preview" srcDoc={src} onLoad={onLoad}
      className={plain ? "aspect-video max-h-full w-full self-center border border-black bg-white" : "aspect-video w-full self-center rounded-[6px] border border-line bg-card shadow-xl"} />
  );
}
