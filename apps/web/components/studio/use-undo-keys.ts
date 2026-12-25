"use client";
import { useEffect } from "react";
import type { Way } from "@/lib/slides/undo-record";

/** Ctrl/Cmd+Z, and Ctrl/Cmd+Shift+Z or Y. */
export const wayOf = (e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">): Way | null => {
  const key = e.key.toLowerCase();
  if (!(e.metaKey || e.ctrlKey) || e.altKey || (key !== "z" && key !== "y")) return null;
  return key === "y" || e.shiftKey ? "redo" : "undo";
};

/** The keys anywhere outside a text field: the other fields of the studio keep their own undo. */
export function useUndoKeys(move: (way: Way) => void, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const way = wayOf(e);
      if (!way || (e.target as Element).closest?.("input,textarea,[contenteditable]")) return;
      e.preventDefault();
      move(way);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
}
