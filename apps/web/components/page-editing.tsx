"use client";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Undo2 } from "lucide-react";
import { ContentFrame } from "@/components/content-frame";
import { useLang, useT } from "@/components/i18n";
import { SLOW_STEP_MS } from "@/components/turn-status";
import { editPageText } from "@/app/(admin)/pages/actions";
import { msg, sentence } from "@/lib/i18n/errors";
import { NO_EDIT_ON_PHONE, onPhone } from "@/lib/pages/phone";
import { newDraftId, TextEdits, type Unsaved } from "@/lib/pages/text-edits";
import { collapsed, hasWords, inOneLine, readSpot, TEXTS_ID, type Line, type Spot } from "@/lib/pages/text-messages";
import { sendsOnEnter } from "@/lib/ui/enter-key";
import { dropUnsentEntry, keepUnsentEntry, readUnsentEntries, readUnsentWord } from "@/lib/unsent";

type Words = Spot & { run: number };
/** `room`: how large the preview is. `typingId`: separate storage id while editing an existing draft so cancelling never touches or resurrects it. */
type Box = Words & { id: number; draftId: string; typingId: string; fromDraft: boolean; text: string; room: { width: number; height: number } };
/** `drawn`: words that a script of the page wrote, or whose place in its source is not certain. `first`: words not saved have to be dealt with before what the person asked for. */
type Notice = "phone" | "drawn" | "empty" | "interrupted" | "first";
/** Why words are kept instead of saved: typing was interrupted, the studio was left in the middle of a word, another version of the page came. */
const KEPT = { keep: msg("text.save"), leave: msg("text.left"), stale: msg("page.stale") };
type Point = { x: number; y: number };

/** So often the page may take the keyboard away from the box, each time within the span of the time before, until editing stops. */
const MOST_INTERRUPTIONS = 3, INTERRUPTION_SPAN = 3000;

/** Saves still on their way when a studio was left, by person and page. The one opened next loads its preview after them: a save takes the place of the version before it, and only then is it known what became of the words. */
const onTheirWay = new Map<string, Promise<void>>();

/** The box around the lines. */
function around(lines: Line[]): Line {
  const x = Math.min(...lines.map((l) => l.x)), y = Math.min(...lines.map((l) => l.y));
  return { x, y, w: Math.max(...lines.map((l) => l.x + l.w)) - x, h: Math.max(...lines.map((l) => l.y + l.h)) - y };
}
const place = (l: Line): CSSProperties => ({ left: l.x, top: l.y, width: l.w, height: l.h });
const isMac = () => /Mac/.test(navigator.platform);
const opens = (e: { ctrlKey: boolean; metaKey: boolean }) => (isMac() ? e.metaKey : e.ctrlKey);
const inField = (el: Element | null) => !!el?.closest("input,textarea,select,[contenteditable],dialog");

/**
 * Changing the words of a free page by clicking them in the studio's preview. The page runs scripts nobody here wrote, so
 * it only says which words the pointer is on. This lays an area of the studio's own over them: a click lands there, the
 * box to type in opens at once with the server's words, and only what is typed in it is saved.
 */
export function usePageEditing(o: {
  deckId: string; me: string; title: string; versionId: string | null; canEdit: boolean;
  /** Why nothing can be changed right now: the AI writes, or somebody has the page. */
  off: boolean;
  onStored: (versionId: string, last: boolean) => void;
  /** The preview came with a version the studio has not heard of. */
  onOther: (versionId: string) => void;
  onRefused: () => void;
}) {
  const t = useT();
  const { lang } = useLang();
  const frame = useRef<HTMLIFrameElement>(null), stage = useRef<HTMLDivElement>(null), area = useRef<HTMLTextAreaElement>(null);
  const [, redraw] = useState(0);
  const [hover, setHover] = useState<Words | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [storeFailed, setStoreFailed] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [mac, setMac] = useState(false);
  const [early, setEarly] = useState(() => onTheirWay.has(`${o.me}:${o.deckId}`));
  /** How many wait for all to be saved: until then nothing more is typed. */
  const [held, setHeld] = useState(0);
  const active = o.canEdit && !o.off && !stopped && !held;

  const latest = useRef({ ...o, active, box });
  const openNow = useRef<Box | null>(null), boxes = useRef(0), composing = useRef(false), interruptions = useRef<number[]>([]), shownPage = useRef<Document | null>(null);
  /** What is in the box: it outlives the element, which is gone first when the studio is left. */
  const typed = useRef(""), remember = useRef<() => boolean>(() => true), forget = useRef<(id: string, ifText?: string) => void>(() => {});

  const tellPage = useCallback((message: object) => {
    try { frame.current?.contentWindow?.frames[0]?.postMessage(message, "*"); } catch { /* the frame is being replaced */ }
  }, []);
  // eslint-disable-next-line react-hooks/refs -- read when words are saved, not while this is drawn
  const [edits] = useState(() => {
    const isOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;
    return new TextEdits({
      save: (change) => {
        if (isOffline()) return Promise.resolve({ ok: false as const, error: msg("text.offline") });
        return editPageText(o.deckId, change).then(
          (r) => (r.ok ? { ok: true as const, ...r.value } : r),
          () => ({ ok: false as const, error: msg(isOffline() ? "text.offline" : "text.save") }),
        );
      },
      show: (shown) => tellPage({ type: "wd:put", ...shown }),
      changed: () => { const ok = remember.current(); redraw((n) => n + 1); return ok; },
      stored: (versionId, last) => latest.current.onStored(versionId, last),
      refused: () => latest.current.onRefused(),
      resolved: (entry) => forget.current(entry.id, entry.text),
      offline: isOffline,
    }, SLOW_STEP_MS);
  });

  // The preview is loaded again only for a version that did not come from here, and not while somebody types or a save is on its way.
  const [frameVersion, setFrameVersion] = useState(o.versionId);
  if (o.versionId !== frameVersion && !box && !edits.waiting && !edits.own(o.versionId)) {
    setFrameVersion(o.versionId);
    setHover(null);
    setStopped(false);
  }

  /** Puts the caret in the box. While it is in a field of the page, Firefox leaves it there and tells nobody, unless the preview lets go of it first. */
  const takeCaret = useCallback(() => {
    frame.current?.blur();
    area.current?.focus();
  }, []);

  /** Ends typing. What an input method still composes is in the box by the time it has lost the caret. */
  const close = useCallback((then: "save" | "discard" | keyof typeof KEPT) => {
    const b = openNow.current, el = area.current;
    if (!b) return;
    openNow.current = null;
    el?.blur();
    const text = el?.value ?? typed.current;
    composing.current = false;
    setBox(null);
    if (then === "discard") {
      forget.current(b.typingId);
    } else if (then !== "save") {
      edits.keep(b.run, b.siblings, text, KEPT[then], b.draftId);
      if (b.typingId !== b.draftId) forget.current(b.typingId);
    } else {
      const clean = collapsed(text);
      if (!edits.change(b.run, b.siblings, text, b.draftId)) {
        setNotice("empty");
        if (!b.fromDraft) forget.current(b.draftId);
      } else if (clean === edits.texts[b.run] && !b.fromDraft) {
        forget.current(b.draftId);
      }
      if (b.typingId !== b.draftId) forget.current(b.typingId);
    }
    remember.current();
  }, [edits]);

  const open = useCallback((spot: Words, at: Point | null) => {
    close("save");
    const existing = edits.draftEntry(spot.run);
    const typingId = newDraftId();
    const next: Box = {
      ...spot,
      id: ++boxes.current,
      draftId: existing?.id ?? typingId,
      typingId,
      fromDraft: !!existing,
      text: existing ? existing.text : edits.texts[spot.run],
      room: { width: stage.current?.clientWidth ?? 0, height: stage.current?.clientHeight ?? 0 },
    };
    openNow.current = next;
    typed.current = next.text;
    interruptions.current = [];
    // the caret has to be in the box before the next key comes
    flushSync(() => { setHover(null); setNotice(null); setBox(next); });
    const el = area.current;
    if (!el) return;
    takeCaret();
    const caret = at && document.caretPositionFromPoint?.(at.x, at.y);
    const offset = caret && caret.offsetNode === el ? caret.offset : el.value.length;
    el.setSelectionRange(offset, offset);
  }, [close, edits, takeCaret]);

  useEffect(() => { latest.current = { ...o, active, box }; });

  // Each unsaved edit is kept under its own id in localStorage, from the first letter on; only saving it or clicking
  // Discard removes it. Opening, reading, closing, or reloading never removes other entries, and an entry removed in
  // another tab is never written back unless new words are typed into it.
  const { deckId, me, canEdit } = o;
  const catchUp = useRef(() => {}), caughtUp = useRef<(() => void)[]>([]);
  /** Words from earlier are in storage, and the preview has not said yet what the page reads. */
  const behind = useRef<() => boolean>(() => false);
  useEffect(() => {
    const key = `${me}:${deckId}`, store = () => localStorage;
    void Promise.resolve(onTheirWay.get(key)).then(() => setEarly(false));
    if (!canEdit) return;
    let known = false;
    const persisted = new Map<string, { text: string; raw: string }>();
    const readAll = () => readUnsentEntries(store, me, deckId, "page-text", readUnsentWord);
    behind.current = () => !known && readAll().length > 0;
    forget.current = (id, ifText) => {
      dropUnsentEntry(store, me, deckId, "page-text", id, ifText);
      persisted.delete(id);
    };
    remember.current = () => {
      if (!known) return true;
      const b = openNow.current;
      const cleanTyped = b ? collapsed(typed.current) : "";
      const hasLiveDraft = !!b && hasWords(cleanTyped) && cleanTyped !== b.text && cleanTyped !== edits.texts[b.run];
      if (b && !hasLiveDraft && persisted.has(b.typingId)) {
        forget.current(b.typingId);
      }
      const boxArg = hasLiveDraft ? { ...b!, draftId: b!.typingId, typed: typed.current } : undefined;
      const left = edits.left(boxArg);
      let failed = false;
      for (const entry of left) {
        const raw = JSON.stringify(entry);
        const prev = persisted.get(entry.id);
        if (prev && prev.raw === raw) continue;
        const textChanged = !prev || prev.text !== entry.text;
        const ok = keepUnsentEntry(store, me, deckId, "page-text", entry.id, entry, !textChanged, prev?.text);
        if (ok) persisted.set(entry.id, { text: entry.text, raw });
        else failed = true;
      }
      setStoreFailed(failed);
      return !failed;
    };
    catchUp.current = () => {
      if (known) return;
      known = true;
      const entries = readAll();
      for (const entry of entries) persisted.set(entry.id, { text: entry.text, raw: JSON.stringify(entry) });
      edits.bringBack(entries);
      caughtUp.current.splice(0).forEach((go) => go());
    };
    return () => {
      close(composing.current ? "leave" : "save");
      if (!edits.waiting) return;
      const rest = edits.settled();
      onTheirWay.set(key, rest);
      void rest.then(() => { if (onTheirWay.get(key) === rest) onTheirWay.delete(key); });
    };
  }, [canEdit, me, deckId, edits, close]);
  useEffect(() => { tellPage({ type: "wd:edit", on: active && !onPhone() }); }, [active, tellPage]);

  useEffect(() => {
    if (!o.canEdit) return;
    const hear = (e: MessageEvent) => {
      const outer = frame.current?.contentWindow, room = stage.current;
      if (!outer || !room || e.source === null || e.source !== outer.frames[0]) return;
      const said = e.data as { type?: unknown; tapped?: unknown } | null, now = latest.current;
      if (said?.type === "wd:ready") {
        const page = frame.current!.contentDocument;
        if (page && page !== shownPage.current) {
          shownPage.current = page;
          const { version, texts, mark } = JSON.parse(page.getElementById(TEXTS_ID)?.textContent || "{}") as { version?: string; texts?: string[]; mark?: string };
          if (version && texts && mark) {
            const known = version === now.versionId || edits.own(version);
            // what the pointer is on, and what is being typed, belong to the page that was there before
            setHover(null);
            if (version !== edits.base) close("stale");
            edits.loaded(version, texts, mark);
            catchUp.current();
            if (!known) now.onOther(version);
          }
        }
        setMac(isMac());
        tellPage({ type: "wd:edit", on: now.active && !onPhone() });
      } else if (said?.type === "wd:no-words") setHover(null);
      else if (said?.type === "wd:words" && now.active) {
        const spot = readSpot(said, edits.texts, { width: room.clientWidth, height: room.clientHeight });
        if (!spot) return;
        const words = spot.run === null ? null : (spot as Words);
        if (said.tapped === true) {
          // pressed in the page itself: by a finger, or before the pointer's place was known here
          if (openNow.current || inField(document.activeElement)) return;
          if (onPhone()) setNotice("phone");
          else if (words) open(words, null);
          else setNotice("drawn");
        } else if (!onPhone()) setHover((was) => (!words || words.run === openNow.current?.run ? null : JSON.stringify(was) === JSON.stringify(words) ? was : words));
      }
    };
    window.addEventListener("message", hear);
    // it may have been ready before anybody listened here
    tellPage({ type: "wd:hello" });
    return () => window.removeEventListener("message", hear);
  }, [o.canEdit, edits, open, close, tellPage]);

  const saveOpen = useCallback(() => {
    const b = openNow.current, el = area.current;
    if (b && el && hasWords(el.value)) {
      const clean = collapsed(el.value);
      if (clean === b.text) return;
      const savedId = edits.change(b.run, b.siblings, el.value, b.draftId);
      b.text = clean;
      if (typeof savedId === "string") {
        b.draftId = savedId;
        b.fromDraft = true;
        if (b.typingId === savedId) b.typingId = newDraftId();
      } else if (savedId === true) {
        const freshId = newDraftId();
        b.draftId = freshId;
        b.typingId = freshId;
        b.fromDraft = false;
      }
      remember.current();
    }
  }, [edits]);

  /** The box lost the caret and nobody pressed anything here: another window has it, or the page took it. */
  const lostCaret = () => {
    const b = openNow.current;
    if (!b) return;
    setTimeout(() => {
      if (openNow.current !== b || document.activeElement === area.current) return;
      if (!document.hasFocus()) { if (!composing.current) saveOpen(); return; }
      const has = document.activeElement;
      if (has && has !== document.body && has !== frame.current) { close("save"); return; }
      const now = Date.now();
      interruptions.current = [...interruptions.current.filter((at) => now - at < INTERRUPTION_SPAN), now];
      if (interruptions.current.length < MOST_INTERRUPTIONS) { takeCaret(); return; }
      close("keep");
      setStopped(true);
      setNotice("interrupted");
    });
  };

  const { waiting } = edits, saving = waiting > 0 || early, unsaved = edits.unsaved.length;
  useEffect(() => {
    const pressed = (e: MouseEvent) => { if (openNow.current && !stage.current?.contains(e.target as Node)) close("save"); };
    const undoKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "z" || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || inField(e.target as Element) || !latest.current.active || !edits.canUndo) return;
      e.preventDefault();
      edits.undo();
    };
    const leaving = (e: BeforeUnloadEvent) => {
      const b = openNow.current;
      if (waiting || unsaved || (b && collapsed(typed.current) !== edits.texts[b.run])) e.preventDefault();
    };
    window.addEventListener("mousedown", pressed, true);
    window.addEventListener("keydown", undoKey);
    window.addEventListener("beforeunload", leaving);
    return () => { window.removeEventListener("mousedown", pressed, true); window.removeEventListener("keydown", undoKey); window.removeEventListener("beforeunload", leaving); };
  }, [close, edits, waiting, unsaved]);

  const at = (e: { clientX: number; clientY: number }): Point => {
    const r = stage.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const pressWords = (e: ReactMouseEvent, words: Words) => {
    if (e.button !== 0) return;
    e.preventDefault();
    if (words.href && opens(e)) return;
    open(words, { x: e.clientX, y: e.clientY });
    // a tab or a button does what it does all the same; links and scroll jumps do not while editing
    if (!words.href) tellPage({ type: "wd:press", ...at(e), edit: true });
  };
  const pressBeside = (e: ReactMouseEvent) => {
    e.preventDefault();
    close("save");
    tellPage({ type: "wd:press", ...at(e) });
  };
  const fit = (el: HTMLTextAreaElement | null) => { if (el) { el.style.height = "auto"; el.style.height = `${el.scrollHeight + 2}px`; } };
  const onInput = (el: HTMLTextAreaElement) => {
    if (!composing.current && el.value.includes("\n")) {
      const caret = inOneLine(el.value.slice(0, el.selectionStart)).length;
      el.value = inOneLine(el.value);
      el.setSelectionRange(caret, caret);
    }
    fit(el);
    typed.current = el.value;
    remember.current();
  };

  const boxStyle = (b: Box): CSSProperties => {
    const l = around(b.lines), { width: W, height: H } = b.room;
    const width = Math.min(Math.max(l.w + 20, 220), W - 8), top = Math.max(4, Math.min(l.y - 7, H - 64));
    return { left: Math.max(4, Math.min(l.x - 10, W - width - 4)), top, width, maxHeight: H - top - 8, fontSize: Math.min(40, Math.max(14, b.size)), fontWeight: b.bold ? 700 : 400 };
  };
  const linkHint = (words: Words, below: number) => words.href && (
    <span className="absolute whitespace-nowrap rounded-full bg-text px-2.5 py-1 text-xs text-background" style={{ left: Math.max(4, around(words.lines).x), top: `clamp(4px, ${below}px, 100% - 32px)` }}>
      {t("按住 {key} 点打开链接", { key: mac ? "⌘" : "Ctrl" })}
    </span>
  );

  const askAi = (ask: () => void) => <button type="button" className="btn-ghost h-8 shrink-0 px-3" onClick={() => { setNotice(null); ask(); }}>{t("让 AI 改")}</button>;
  const said: Record<Notice, ReactNode> = {
    phone: t(NO_EDIT_ON_PHONE),
    drawn: t("这些字不能点着改，请让 AI 改。"),
    empty: sentence(lang, msg("text.empty")),
    interrupted: t("这个网页一直在打断你打字，所以先停下了。请让 AI 改。"),
    first: t("还有字没有保存。先点重试，或选不要了，再发布或发给 AI。"),
  };
  const shown = notice === "first" && !unsaved ? null : notice;
  const preview = (ask: () => void) => (
    <div ref={stage} className="relative size-full overflow-hidden rounded-2xl bg-background">
      {early ? <p role="status" className="p-8 text-center text-sm text-muted">{t("保存中…")}</p>
        : <ContentFrame ref={frame} src={`/api/decks/${o.deckId}/preview?v=${frameVersion}`} title={o.title} className="block size-full border-0" />}
      {box && <div data-edit-around className="absolute inset-0" onMouseDown={pressBeside} onMouseMove={(e) => tellPage({ type: "wd:look", ...at(e) })} />}
      {active && hover && (
        <div data-edit-words onMouseLeave={() => setHover(null)}>
          <div aria-hidden="true" className="pointer-events-none absolute rounded-sm outline-1 outline-offset-4 outline-dashed outline-line-strong" style={place(around(hover.lines))} />
          {hover.lines.map((l, i) => (
            <div key={i} className="absolute cursor-text" style={place(l)} onMouseDown={(e) => pressWords(e, hover)}
              onClick={(e) => { if (hover.href && opens(e)) window.open(hover.href, "_blank", "noopener,noreferrer"); }}
              onMouseMove={(e) => tellPage({ type: "wd:look", ...at(e) })}
              onWheel={(e) => { if (box) return; const by = e.deltaMode ? 16 : 1; setHover(null); tellPage({ type: "wd:wheel", ...at(e), dx: e.deltaX * by, dy: e.deltaY * by }); }} />
          ))}
          {linkHint(hover, around(hover.lines).y + around(hover.lines).h + 8)}
        </div>
      )}
      {box && (
        <>
          <textarea key={box.id} ref={(el) => { area.current = el; fit(el); }} rows={1} defaultValue={box.text} aria-label={t("改这段字")} spellCheck={false}
            className="absolute resize-none overflow-y-auto rounded-lg border-2 border-text bg-background px-2 py-1 leading-snug text-text outline-none" style={boxStyle(box)}
            onInput={(e) => onInput(e.currentTarget)} onBlur={lostCaret}
            onCompositionStart={() => { composing.current = true; }}
            onCompositionEnd={(e) => { composing.current = false; onInput(e.currentTarget); if (!document.hasFocus()) saveOpen(); }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (sendsOnEnter(e) || e.key === "Tab") { e.preventDefault(); close("save"); }
              else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close("discard"); }
            }} />
          {linkHint(box, (boxStyle(box).top as number) - 32)}
        </>
      )}
      {(shown || storeFailed || unsaved > 0) && (
        <div className="absolute inset-x-3 bottom-3 flex max-h-[50%] flex-col gap-2 overflow-y-auto">
          {shown && (
            <div role="status" className="note flex flex-wrap items-center gap-x-3 gap-y-2 border border-line bg-background">
              <span className="min-w-40 flex-1">{said[shown]}</span>
              <span className="flex gap-3">
                {shown !== "first" && askAi(ask)}
                <button type="button" className="btn-ghost h-8 shrink-0 px-3" onClick={() => setNotice(null)}>{t("关闭")}</button>
              </span>
            </div>
          )}
          {storeFailed && (
            <div role="alert" className="note border border-line bg-background font-semibold">{t("浏览器存不下，关页会丢，请复制")}</div>
          )}
          {edits.unsaved.map((u) => <NotSaved key={u.id} entry={u} retry={() => edits.retry(u)} drop={() => edits.drop(u)} onCopy={() => edits.markCopied(u)} off={!o.canEdit || o.off || held > 0 || edits.base === null} />)}
        </div>
      )}
    </div>
  );

  const controls = o.canEdit && o.versionId !== null && (
    <>
      {(saving || unsaved > 0 || edits.saved) && <span role="status" className="text-xs text-muted max-sm:hidden">{t(saving ? "保存中…" : unsaved ? "还没保存" : "已保存")}</span>}
      <button type="button" disabled={!active || !edits.canUndo} onClick={() => edits.undo()} className="btn-ghost h-9 gap-1.5 px-3 max-sm:hidden"><Undo2 size={16} /><span>{t("撤销@edit")}</span></button>
    </>
  );

  return {
    /** `ask` opens the chat with the AI. */
    preview, controls,
    /** Whether that version came from changes made here. */
    own: edits.own,
    /** A save is on its way, so what the server says about the page may be from before it. */
    saving: () => edits.waiting > 0,
    /** Resolves when all that was typed is saved, or known not to be. */
    settled: () => { close("save"); return edits.settled(); },
    /** Somebody waits for `allSaved`. */
    held: held > 0,
    /**
     * The same, and whether all of it is saved, what was typed before the studio was opened again included. If not, the
     * notice over the preview says that this comes first. Each save gives up by itself, and so does the wait for the preview.
     */
    allSaved: async () => {
      setHeld((n) => n + 1);
      close("save");
      await onTheirWay.get(`${o.me}:${o.deckId}`);
      if (behind.current()) {
        await new Promise<void>((go) => { caughtUp.current.push(go); setTimeout(go, SLOW_STEP_MS); });
        catchUp.current();
      }
      await edits.settled();
      setHeld((n) => n - 1);
      if (edits.unsaved.length) setNotice("first");
      return !edits.unsaved.length;
    },
  };
}

/** Words the server did not take, with the reason. They stay until the person has done something with them. */
function NotSaved({ entry, retry, drop, onCopy, off }: { entry: Unsaved; retry: () => void; drop: () => void; onCopy: () => void; off: boolean }) {
  const t = useT();
  const { lang } = useLang();
  const [copied, setCopied] = useState(false);
  return (
    <div role="alert" className="note flex flex-wrap items-center gap-x-3 gap-y-2 border border-line bg-background">
      <span className="min-w-40 flex-1 break-words">
        <span className="font-semibold">{entry.gone ? t("页面已更新，请复制后重新点选") : sentence(lang, entry.why)}</span>
        <span className="block select-text text-muted">{t("你的字：{text}", { text: entry.text })}</span>
      </span>
      <span className="flex flex-wrap gap-x-3 gap-y-2">
        {!entry.gone && <button type="button" disabled={off} className="btn-ghost h-8 shrink-0 px-3" onClick={retry}>{t("重试")}</button>}
        <button type="button" className="btn-ghost h-8 shrink-0 px-3" onClick={() => { onCopy(); void navigator.clipboard?.writeText(entry.text).then(() => setCopied(true), () => {}); }}>{t(copied ? "已复制" : "复制")}</button>
        <button type="button" className="btn-ghost h-8 shrink-0 px-3" onClick={drop}>{t("不要了")}</button>
      </span>
    </div>
  );
}
