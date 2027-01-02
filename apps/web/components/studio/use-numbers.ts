"use client";
import { useRef, useState } from "react";
import type { DeckData, DeckValue } from "@webdeck/deck";
import { updateValue } from "@/app/(admin)/slides/actions";
import { msg, type Message } from "@/lib/i18n/errors";
import { noAnswer } from "@/lib/no-answer";
import { editText, parseEditInput } from "@/lib/slides/studio";

/** How long one number may be on its way before whoever waits is told. An answer that comes later still counts. */
const PATIENCE_MS = 8_000;
/** How long all of them together may take: an empty window is open meanwhile. Enough for a slide with 20 numbers at 1.5 s each. */
const ALL_PATIENCE_MS = 30_000;

type Value = DeckValue["value"];
/** A number typed in the panel, until the server is known to have it. */
export type TypedNumber = {
  text: string;
  /** The number the person typed over, as they saw it. A newer one from the server does not replace it: they have not decided about that one. */
  over: DeckValue;
  /** Sent, with no answer yet or none that came through: the server may have any of these, or `over`. */
  sent: Value[];
  /** `idle`: being typed. `saving`: to be saved, or on its way. `error`: nobody waits for it any more. `changed`: somebody else changed the number, and the person has to choose. */
  state: "idle" | "saving" | "error" | "invalid" | "changed";
  error?: Message;
};

/** The value that is typed; null when it is none. An empty field stands for the number typed over. */
const valueOf = ({ text, over }: TypedNumber): Value | null =>
  text.trim() && text.trim() !== editText(over) ? parseEditInput(text, over) : over.value;

/** The slides' numbers as this studio shows them, and their one way to the server. `onSaved` hears when the server has answered. */
export function useNumbers({ deckId, userId, initial, onSaved, textSent }: {
  deckId: string; userId: string; initial: DeckData; onSaved: () => void;
  /** Resolves when no text is on its way. The browser sends a number only after it, so its time does not count before. */
  textSent: () => Promise<void>;
}) {
  const [shown, setShown] = useState({ data: initial, typed: {} as Record<string, TypedNumber> });
  // what waits for a save looks here, not at what was drawn when it began to wait
  const now = useRef(shown);
  const waiting = useRef<(() => void)[]>([]);
  const patience = useRef<{ one?: ReturnType<typeof setTimeout>; all?: ReturnType<typeof setTimeout> }>({});
  const running = useRef(false);
  const onItsWay = useRef(false);

  const isSaving = () => Object.values(now.current.typed).some((n) => n.state === "saving");
  const put = (next: Partial<typeof shown>) => {
    now.current = { ...now.current, ...next };
    setShown(now.current);
    if (isSaving()) return;
    clearTimeout(patience.current.all);
    waiting.current.splice(0).forEach((done) => done());
  };
  const withNumber = (key: string, next: TypedNumber | null) => {
    const typed = { ...now.current.typed };
    delete typed[key];
    return next ? { ...typed, [key]: next } : typed;
  };
  const set = (key: string, next: TypedNumber | null) => put({ typed: withNumber(key, next) });

  /** Nobody waits any longer. What is on its way stays so, and its answer is taken in when it comes. */
  const giveUp = () => put({ typed: Object.fromEntries(Object.entries(now.current.typed).map(([key, n]) => [key, n.state === "saving" ? { ...n, state: "error" as const, error: msg("save.unknown") } : n])) });
  const waitForOne = () => {
    clearTimeout(patience.current.one);
    patience.current.one = setTimeout(() => { patience.current.one = undefined; giveUp(); }, PATIENCE_MS);
  };

  /** What is to be sent for `key`; undefined when nothing is, and then the number is settled or marked. */
  const toSend = (key: string): Value | undefined => {
    const n = now.current.typed[key], value = valueOf(n);
    // while a save is unanswered, the number typed over is one to be saved too: the server may have another
    if (!now.current.data.values[key] || (value === n.over.value && !n.sent.length)) set(key, null);
    else if (value === null) set(key, { ...n, state: "invalid" });
    else return value;
  };

  const answered = (key: string, value: Value, ok: boolean, data: DeckData) => {
    const n = now.current.typed[key], latest = data.values[key];
    const isOwn = latest && n?.sent.includes(latest.value) && latest.edited?.by === userId;
    const settled = !n || !latest || (ok && valueOf(n) === value) || valueOf(n) === latest.value;
    // an emptied field stands for the number typed over, so that one stays until the field is left
    const next = settled ? null : isOwn && !n.text.trim() ? n : isOwn ? { ...n, over: latest, sent: [], error: undefined } : { ...n, sent: [], state: "changed" as const, error: undefined };
    put({ data, typed: withNumber(key, next) });
    onSaved();
  };

  /** Sends what is to be saved, one number at a time as the browser does, until nothing is. */
  const run = async () => {
    if (running.current) return;
    running.current = true;
    for (let key; (key = Object.keys(now.current.typed).find((k) => now.current.typed[k].state === "saving"));) {
      await textSent();
      const n = now.current.typed[key];
      const value = n?.state === "saving" ? toSend(key) : undefined;
      if (value === undefined) continue;
      set(key, { ...n, sent: [...n.sent, value] });
      onItsWay.current = true;
      waitForOne();
      try {
        const r = await updateValue(deckId, key, value, n.over.value);
        onItsWay.current = false;
        clearTimeout(patience.current.one);
        patience.current.one = undefined;
        if (r.ok) answered(key, value, true, r.value);
        else if (r.latest) answered(key, value, false, r.latest);
        else {
          const left = now.current.typed[key];
          if ((left?.state === "saving" || left?.state === "error") && valueOf(left) === value) set(key, { ...left, state: "error", error: r.error });
        }
      } catch (e) {
        onItsWay.current = false;
        clearTimeout(patience.current.one);
        patience.current.one = undefined;
        const left = now.current.typed[key];
        if ((left?.state === "saving" || left?.state === "error") && valueOf(left) === value) set(key, { ...left, state: "error", error: noAnswer(e, "save.unknown") });
      }
    }
    running.current = false;
  };

  /** Saves what is typed for `key`. `decided`: the number changed elsewhere, and the person chose what they typed. */
  const save = (key: string, decided = false) => {
    const n = now.current.typed[key];
    // the number changed elsewhere: leaving the field is no answer to which of the two counts
    if (!n || (n.state === "changed" && !decided)) return;
    if (decided) set(key, { ...n, over: now.current.data.values[key] ?? n.over });
    if (toSend(key) === undefined) return;
    const asked = now.current.typed[key];
    set(key, { ...asked, text: asked.text.trim() ? asked.text : editText(asked.over), state: "saving", error: undefined });
    clearTimeout(patience.current.all);
    patience.current.all = setTimeout(giveUp, ALL_PATIENCE_MS);
    if (onItsWay.current && !patience.current.one) waitForOne();
    void run();
  };

  return {
    ...shown, save,
    hasUnsaved: () => Object.keys(now.current.typed).length > 0,
    /** The person typed `text`, or with null goes back to the number the server has. */
    type: (key: string, text: string | null) => {
      const n = now.current.typed[key] ?? { over: now.current.data.values[key], sent: [], state: "idle" };
      // an unanswered save may still change the number, so going back is one more thing to save
      if (text === null) set(key, n.sent.length ? { ...n, text: editText(n.over), state: "idle", error: undefined } : null);
      else set(key, { ...n, text, state: n.state === "changed" ? n.state : "idle", error: undefined });
    },
    setData: (data: DeckData) => put({ data }),
    /** Saves everything typed. Resolves to the keys of what the server still does not have. */
    saved: async (): Promise<string[]> => {
      Object.keys(now.current.typed).forEach((key) => save(key));
      if (isSaving()) await new Promise<void>((done) => waiting.current.push(done));
      return Object.keys(now.current.typed);
    },
  };
}
