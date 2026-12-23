"use client";
import { useEffect, useRef } from "react";

/**
 * Undo and redo over a studio's Markdown. `edit` records a change, and changes made within a second of each other are
 * one step. Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z (or Y) work anywhere outside a text field, which keeps its own undo.
 */
export function useHistory(current: string, apply: (next: string) => void, enabled: boolean) {
  const h = useRef({ past: [] as string[], future: [] as string[], at: 0 });
  const edit = (next: string) => {
    if (next === current) return;
    const now = Date.now();
    if (now - h.current.at > 1000) h.current.past.push(current);
    h.current.at = now;
    h.current.future = [];
    apply(next);
  };
  const step = (from: "past" | "future") => {
    const next = h.current[from].pop();
    if (next === undefined) return;
    h.current[from === "past" ? "future" : "past"].push(current);
    h.current.at = 0;
    apply(next);
  };
  const undo = () => step("past");
  const redo = () => step("future");
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (!(e.metaKey || e.ctrlKey) || (key !== "z" && key !== "y") || (e.target as Element).closest?.("input,textarea,[contenteditable]")) return;
      e.preventDefault();
      if (key === "y" || e.shiftKey) redo(); else undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  /** Brings the earlier texts up to a draft that came from elsewhere, so that undoing does not take its changes back. */
  const rebase = (onto: (text: string) => string) => {
    for (const side of ["past", "future"] as const) h.current[side] = h.current[side].map(onto).filter((text, i, all) => text !== all[i - 1]);
    h.current.at = 0;
  };
  return { edit, undo, redo, rebase };
}
