import { useEffect, useRef, useState } from "react";

/** A menu that drops from a button. `box` holds both. It closes on a press outside, when the focus goes elsewhere, and on Esc, which goes back to the button. A press in the preview, a page of its own, is not heard here, so while a menu is open a clear sheet lies over it (.preview-box in globals.css). */
export function useMenu() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      setOpen(false);
      button.current?.focus();
    };
    // Of a focus that goes into a frame only the window's blur is heard, and Firefox names the frame a moment after it. What holds the
    // menu itself, such as <body>, has the focus when nothing else does.
    const moved = () => setTimeout(() => {
      const at = document.activeElement;
      if (at && !at.contains(box.current) && !box.current?.contains(at)) setOpen(false);
    });
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    document.addEventListener("focusin", moved);
    window.addEventListener("blur", moved);
    document.documentElement.toggleAttribute("data-menu-open", true);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key);
      document.removeEventListener("focusin", moved);
      window.removeEventListener("blur", moved);
      document.documentElement.toggleAttribute("data-menu-open", false);
    };
  }, [open]);

  return { open, setOpen, box, button };
}
