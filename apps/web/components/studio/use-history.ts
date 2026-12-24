"use client";
import { useEffect, useRef, type KeyboardEvent as BoxKey } from "react";
import { flushSync } from "react-dom";
import { follow, isAt, STEP_MS, stepBox, type Trail } from "@/lib/slides/box-trail";

/** Which way a key asks to go, or null for any other key. */
const wayOf = (e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">): "undo" | "redo" | null => {
  const key = e.key.toLowerCase();
  if (!(e.metaKey || e.ctrlKey) || (key !== "z" && key !== "y")) return null;
  return key === "y" || e.shiftKey ? "redo" : "undo";
};

/**
 * Undo and redo over a studio's Markdown. `edit` records a change, and changes made within a second of each other are
 * one step. Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z (or Y) work anywhere outside a text field, which keeps its own undo.
 * Where the browser has lost that undo (WebKit, see box-trail.ts), `box` stands in for it, for as long as the last step
 * was made in that box.
 */
export function useHistory(current: string, apply: (next: string) => void, enabled: boolean) {
  const h = useRef({ past: [] as string[], future: [] as string[], at: 0 });
  const trail = useRef<Trail | null>(null);
  const change = (next: string) => {
    if (next === current) return;
    const now = Date.now();
    if (now - h.current.at > STEP_MS) h.current.past.push(current);
    h.current.at = now;
    h.current.future = [];
    apply(next);
  };
  const edit = (next: string) => {
    if (next !== current) trail.current = null;
    change(next);
  };
  const step = (from: "past" | "future") => {
    const next = h.current[from].pop();
    if (next === undefined) return;
    h.current[from === "past" ? "future" : "past"].push(current);
    h.current.at = 0;
    trail.current = null;
    apply(next);
  };
  const undo = () => step("past");
  const redo = () => step("future");
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const way = wayOf(e);
      if (!way || (e.target as Element).closest?.("input,textarea,[contenteditable]")) return;
      e.preventDefault();
      if (way === "redo") redo(); else undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  /** Brings the earlier texts up to a draft that came from elsewhere, so that undoing does not take its changes back. */
  const rebase = (onto: (text: string) => string) => {
    for (const side of ["past", "future"] as const) h.current[side] = h.current[side].map(onto).filter((text, i, all) => text !== all[i - 1]);
    h.current.at = 0;
    trail.current = null;
  };
  const box = {
    /** The box at `index` made `next` of the slides: `before` and `text` are what it said and says now. */
    edit: (el: HTMLTextAreaElement, c: { index: number; before: string; text: string; inputType: string; next: string }) => {
      const { next: markdown, ...rest } = c;
      const more = { undo: document.queryCommandEnabled("undo"), redo: document.queryCommandEnabled("redo") };
      trail.current = follow(trail.current, { ...rest, box: el, was: current, markdown, at: Date.now(), more });
      change(markdown);
    },
    /**
     * For a key pressed in the box. The browser's own undo and redo come first; when it has none left, `show` puts the
     * text of that step in the box and gives the slides it makes. Returns whether that was done.
     */
    onKey: (e: BoxKey<HTMLTextAreaElement>, index: number, show: (text: string) => string): boolean => {
      const way = wayOf(e);
      if (!enabled || !way || e.nativeEvent.isComposing) return false;
      const ours = !!trail.current?.ours;
      if (!ours && document.queryCommandEnabled(way)) return false;
      const place = { box: e.currentTarget, index, markdown: current, text: e.currentTarget.value };
      const step = stepBox(trail.current, place, way);
      // what the browser may still have is from before the steps made here
      if (step || (ours && isAt(trail.current, place))) e.preventDefault();
      if (!step) return false;
      flushSync(() => {
        const next = show(step.text);
        trail.current = { ...step.trail, markdown: next };
        change(next);
      });
      return true;
    },
  };
  return { edit, undo, redo, rebase, box };
}
