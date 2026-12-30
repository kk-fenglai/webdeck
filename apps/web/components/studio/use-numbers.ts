"use client";
import { useRef, useState } from "react";
import type { DeckData } from "@webdeck/deck";
import { updateValue } from "@/app/(admin)/slides/actions";
import { editText, parseEditInput } from "@/lib/slides/studio";

/** How long a number may be on its way before whoever waits for it is told. An answer that comes later still counts. */
const PATIENCE_MS = 8_000;

/** A number typed in the panel that the server does not have, and how saving it went. */
export type TypedNumber = { text: string; state: "idle" | "saving" | "error" | "invalid" | "changed" };

/** The slides' numbers as this studio shows them, and their one way to the server. `onSaved` hears when the server has answered. */
export function useNumbers({ deckId, initial, onSaved }: { deckId: string; initial: DeckData; onSaved: () => void }) {
  const [shown, setShown] = useState({ data: initial, typed: {} as Record<string, TypedNumber> });
  // what waits for a save looks here, not at what was drawn when it began to wait
  const now = useRef(shown);
  const put = (next: Partial<typeof shown>) => { now.current = { ...now.current, ...next }; setShown(now.current); };
  const type = (key: string, next: TypedNumber | null) => {
    const typed = { ...now.current.typed };
    delete typed[key];
    put({ typed: next ? { ...typed, [key]: next } : typed });
  };
  const underWay = useRef(new Map<string, Promise<void>>());

  /** Sends what is typed for `key`. `decided`: the number changed elsewhere, and the person chose what they typed. */
  const save = (key: string, decided = false): Promise<void> => {
    const going = underWay.current.get(key);
    if (going) return going;
    const typed = now.current.typed[key], v = now.current.data.values[key];
    // the number changed elsewhere: leaving the field is no answer to which of the two counts
    if (!typed || (typed.state === "changed" && !decided)) return Promise.resolve();
    const { text } = typed;
    const value = v && text.trim() && text.trim() !== editText(v) ? parseEditInput(text, v) : v?.value;
    if (!v || value === v.value) { type(key, null); return Promise.resolve(); }
    if (value === null || value === undefined) { type(key, { text, state: "invalid" }); return Promise.resolve(); }
    type(key, { text, state: "saving" });
    // something else may have been typed since a save that took too long
    const settle = (next: TypedNumber | null) => { if (now.current.typed[key]?.text === text) type(key, next); };
    const sent = updateValue(deckId, key, value, v.value).then((r) => {
      put({ data: r.ok ? r.value : r.latest });
      onSaved();
      settle(r.ok ? null : { text, state: "changed" });
    }).catch(() => settle({ text, state: "error" }));
    const waited = new Promise<void>((done) => {
      const late = setTimeout(() => { settle({ text, state: "error" }); done(); }, PATIENCE_MS);
      void sent.then(() => { clearTimeout(late); done(); });
    }).finally(() => underWay.current.delete(key));
    underWay.current.set(key, waited);
    return waited;
  };

  return {
    ...shown, type, save,
    setData: (data: DeckData) => put({ data }),
    /** Saves everything typed. Resolves to the keys of what the server still does not have. */
    saved: async (): Promise<string[]> => {
      await Promise.all(Object.keys(now.current.typed).map((key) => save(key)));
      return Object.keys(now.current.typed);
    },
  };
}
