"use client";
import { useEffect, useRef, useState } from "react";
import { keepReportText, saveReportText, type SavedDraft, type TextSaved } from "@/app/(admin)/slides/actions";
import { isUnsure, type Message } from "@/lib/i18n/errors";
import { noAnswer } from "@/lib/no-answer";
import { carryOwn } from "@/lib/slides/carry";
import { editOver, madeFrom, mergeDrafts, type Conflict } from "@/lib/slides/merge-draft";
import type { Typed } from "@/lib/slides/text-box";
import { changedPlace, UndoRecord, type By, type Edit, type Way } from "@/lib/slides/undo-record";
import { keepUnsent, readUnsent, readUnsentText } from "@/lib/unsent";

const SAVE_AFTER_MS = 1000;
/** Sends in a row while the draft keeps changing under this one. */
const MAX_ROUNDS = 5;
/** How far the preview can be behind, in edits. */
const MAX_OWN = 50;

/**
 * `busy`: an AI turn holds the slides, and the text waits here for its end. `conflict`: someone else changed the same
 * slides, and the person has to choose.
 */
export type SaveState = "idle" | "pending" | "saved" | "failed" | "busy" | "conflict";

/**
 * The slides' Markdown as this studio shows it, and its way to the server. A save names the draft it was typed over; when
 * the server has another one by now, both are put together slide by slide, or the person is asked. Until the server has
 * the text it is also kept in this tab, so that a reload or going back does not lose it.
 */
export function useDraft(o: {
  deckId: string; userId: string; canEdit: boolean; initial: SavedDraft;
  onBusy: () => void;
  /** A text that was not used is now in the version list. `instead`: the words that took the place of this person's, and where. */
  onKept: (instead: { source: string; slide: number; offset: number } | null) => void;
  /** Called when a server draft merged into the local text (on refresh, auto-save, or conflict resolution). */
  onMerged?: (before: string, after: string) => void;
  /** Whether something is typed that is not in the text yet. */
  loose: (text: string) => boolean;
}) {
  const { deckId, userId, canEdit } = o;
  const [record, setRecord] = useState(() => UndoRecord.start(o.initial.markdown));
  const [state, setState] = useState<SaveState>("idle");
  const [error, setError] = useState<Message | null>(null);
  const [conflict, setConflict] = useState<(Conflict & { theirs: SavedDraft }) | null>(null);
  const [deciding, setDeciding] = useState(false);
  /** This browser had no room for the text, so only this page has it. */
  const [unkept, setUnkept] = useState(false);

  const now = useRef(record);
  /** The texts that differ from the one there is now only by what this person did. The preview shows one of them for a moment after an undo. */
  const own = useRef([record.text]);
  const put = (next: UndoRecord) => { now.current = next; setRecord(next); };
  const isOwn = (...texts: string[]) => { own.current = [...own.current, ...texts].slice(-MAX_OWN); };
  /** Somebody else's words are in the text from here on. */
  const arrive = (text: string, by: By) => {
    if (text !== now.current.text) own.current = [text];
    put(now.current.arrived(text, by));
  };
  /** The newest draft of the server this studio's text contains. */
  const server = useRef(o.initial);
  /** The text the server does not have; null when it has it. */
  const unsaved = useRef<string | null>(null);
  /** Sent, with no answer yet or none that came through: a draft equal to one of these is this person's own. */
  const sent = useRef<string[]>([]);
  /** Slides this person went on with over words somebody else changed too, and what they were made from: to be asked about before the next save. */
  const apart = useRef<{ slide: number | null; was: string }[]>([]);
  const kept = useRef<string | null>(null);
  const asked = useRef<typeof conflict>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saving = useRef<Promise<void>>(Promise.resolve());
  const told = useRef(o);
  useEffect(() => { told.current = o; });

  const ask = (next: typeof conflict) => { asked.current = next; setConflict(next); };
  /** The draft as it was where the two went apart. No draft has its mark, so the server does not take a save over it. */
  const parting = (): SavedDraft => (apart.current.length ? { ...server.current, markdown: apart.current.reduce(madeFrom, server.current.markdown), mark: "" } : server.current);
  const remember = () => {
    const store = () => sessionStorage;
    const text = unsaved.current;
    if (text !== null) {
      const { markdown: base, mark, changedAt } = parting();
      setUnkept(!keepUnsent(store, userId, deckId, "slides-text", { text, base, mark, changedAt, sent: sent.current }));
      kept.current = text;
    } else if (kept.current !== null) {
      // a studio opened since may have kept a newer text; that one is not this studio's to forget
      if (readUnsent(store, userId, deckId, "slides-text", readUnsentText)?.text === kept.current) keepUnsent(store, userId, deckId, "slides-text", null);
      kept.current = null;
    }
  };
  /** From here on the text contains `draft`, and shows `text`; what differs is still to be saved. */
  const showOver = (draft: SavedDraft, text: string) => {
    const before = now.current.text;
    server.current = draft;
    sent.current = [];
    unsaved.current = text === draft.markdown ? null : text;
    ask(null);
    setError(null);
    arrive(text, "other");
    setState(unsaved.current === null ? "saved" : "pending");
    remember();
    if (text !== before) told.current.onMerged?.(before, text);
  };

  /** Takes in the server's draft. False when only the person can say how. */
  const takeIn = (draft: SavedDraft): boolean => {
    const mine = unsaved.current;
    if (draft.markdown === server.current.markdown || (mine !== null && sent.current.includes(draft.markdown))) {
      server.current = draft;
      ask(null);
      remember();
      return true;
    }
    const r = mine === null ? { merged: draft.markdown } : mergeDrafts(server.current.markdown, mine, draft.markdown);
    if ("merged" in r) {
      showOver(draft, r.merged);
      return true;
    }
    ask({ ...r.conflict, theirs: draft });
    setError(null);
    setState("conflict");
    remember();
    return false;
  };

  const accepted = (saved: SavedDraft) => {
    if (saved.changedAt >= server.current.changedAt) server.current = saved;
    sent.current = [];
    ask(null);
    setError(null);
    if (unsaved.current === saved.markdown) { unsaved.current = null; setState("saved"); } else setState("pending");
    remember();
  };

  const refused = (r: { error: Message; busy?: boolean } | null) => {
    setError(r && !r.busy ? r.error : null);
    setState(asked.current ? "conflict" : r?.busy ? "busy" : "failed");
    if (r?.busy) told.current.onBusy();
  };

  /** Saves what is not saved. One at a time, in order; with `all`, also what is typed while it runs. */
  const flush = (all = false): Promise<void> => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (unsaved.current === null) return saving.current;
    saving.current = saving.current.then(async () => {
      for (let round = 0; round < MAX_ROUNDS && unsaved.current !== null; round++) {
        if (apart.current.length) {
          const theirs = asked.current?.theirs ?? server.current;
          server.current = parting();
          apart.current = [];
          if (!takeIn(theirs)) return;
          continue;
        }
        const next = unsaved.current;
        sent.current = [...sent.current.filter((s) => s !== next), next].slice(-3);
        remember();
        const r = await saveReportText(deckId, next, server.current.mark).catch((e): TextSaved => ({ ok: false, error: noAnswer(e, "form.unanswered") }));
        if (r.ok) {
          accepted(r.value);
          if (!all) return;
        } else if (r.latest) {
          if (!takeIn(r.latest)) return;
        } else {
          refused(r);
          return;
        }
      }
      if (unsaved.current !== null) refused(null);
    });
    return saving.current;
  };

  /** The text is this person's to save. */
  const toSave = (next: UndoRecord) => {
    const changed = next.text !== now.current.text;
    put(next);
    if (!changed) return;
    isOwn(next.text);
    unsaved.current = next.text;
    setState((s) => (s === "conflict" ? s : "pending"));
    remember();
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_AFTER_MS);
  };
  /** What this person made of the text themselves: undo takes it back. `over`: the text they made it from; somebody else's words may have come since. */
  const ownEdit = (next: string, how: Omit<Edit, "at">, over: string) => {
    const alone = own.current.includes(over);
    const edited = alone ? { merged: carryOwn(over, next, now.current.text) } : editOver(over, next, now.current.text);
    if (alone) isOwn(next);
    if ("mine" in edited && edited.mine !== now.current.text) apart.current.push(edited);
    toSave(now.current.ownStep("mine" in edited ? edited.mine : edited.merged, { ...how, at: Date.now() }));
  };
  const move = (way: Way, typed: Typed | null) => {
    const moved = now.current.moved(way, typed);
    if (moved) toSave(moved.record);
    return moved;
  };

  /** The person's answer to a conflict. The side that is not used becomes a version before anything is replaced. */
  const decide = (side: "mine" | "theirs"): Promise<void> => {
    setDeciding(true);
    const decided = saving.current.then(async () => {
      const mine = unsaved.current, theirs = asked.current?.theirs;
      if (mine === null || !theirs) return false;
      const r = mergeDrafts(server.current.markdown, mine, theirs.markdown, side);
      if (!("merged" in r)) return false;
      let draft = theirs;
      if (side === "theirs") {
        const done = await keepReportText(deckId, mine).catch((e) => ({ ok: false as const, error: noAnswer(e, "step.unknown") }));
        if (!done.ok) { refused(done); return false; }
      } else {
        const done = await saveReportText(deckId, r.merged, theirs.mark, { keepReplaced: true }).catch((e): TextSaved => ({ ok: false, error: noAnswer(e, "save.unknown") }));
        if (!done.ok) {
          if (done.latest) return takeIn(done.latest);
          refused(done);
          return false;
        }
        draft = done.value;
      }
      // what was typed while the answer was on its way goes on top
      const typed = unsaved.current ?? mine;
      const edited = editOver(mine, typed, r.merged);
      if ("mine" in edited) apart.current.push(edited);
      const shown = "mine" in edited ? edited.mine : edited.merged;
      showOver(draft, shown);
      told.current.onKept(side === "theirs" ? { source: shown, ...changedPlace(typed, shown) } : null);
      return true;
    }).finally(() => setDeciding(false));
    saving.current = decided.then(() => {});
    return decided.then((ok) => (ok ? flush() : undefined));
  };

  const live = useRef({ flush });
  useEffect(() => { live.current = { flush }; });
  useEffect(() => {
    const left = canEdit ? readUnsent(() => sessionStorage, userId, deckId, "slides-text", readUnsentText) : null;
    if (left && unsaved.current === null) {
      server.current = { markdown: left.base, mark: left.mark, changedAt: left.changedAt };
      sent.current = left.sent;
      unsaved.current = kept.current = left.text;
      arrive(left.text, "other");
      setState("pending");
      void live.current.flush();
    }
    const onLeave = (e: BeforeUnloadEvent) => { if (unsaved.current !== null) void live.current.flush(); else if (!told.current.loose(now.current.text)) return; e.preventDefault(); };
    const onOnline = () => void live.current.flush();
    window.addEventListener("beforeunload", onLeave);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("beforeunload", onLeave);
      window.removeEventListener("online", onOnline);
      void live.current.flush();
    };
  }, [canEdit, userId, deckId]);

  return {
    markdown: record.text, state, error, conflict, deciding, unkept, ownEdit, move, decide,
    /** Nobody knows whether the text was saved, so nothing on the screen may say that it was not. */
    unsure: isUnsure(error),
    /** The person left the text box. */
    leftBox: () => put(now.current.left()),
    /** Why there is nothing to undo or redo; null when there is. */
    none: (way: Way) => record.none(way),
    save: () => flush(),
    /** Resolves to whether the server has everything typed here. */
    saved: () => flush(true).then(() => unsaved.current === null),
    /** Resolves when no save is on its way any more. */
    underWay: () => saving.current,
    hasUnsaved: () => unsaved.current !== null,
    mark: () => server.current.mark,
    changedAt: () => server.current.changedAt,
    /** The page was read from the server again. An answer older than what is known here changes nothing; returns the resulting draft and whether it merged in (false when a conflict left the shown text unchanged). */
    arrived: (draft: SavedDraft): { markdown: string; merged: boolean } | null => {
      if (draft.changedAt <= server.current.changedAt) return null;
      const merged = takeIn(draft);
      if (merged && unsaved.current !== null) void flush();
      return { markdown: now.current.text, merged };
    },
    /** The server replaced the draft at this studio's own request: an AI turn, an earlier version. */
    replaced: (text: string, mark: string, by: By) => {
      server.current = { markdown: text, mark, changedAt: server.current.changedAt };
      sent.current = [];
      apart.current = [];
      unsaved.current = null;
      ask(null);
      setError(null);
      arrive(text, by);
      setState("idle");
      remember();
    },
  };
}
