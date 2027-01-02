"use client";
import { useRouter } from "next/navigation";
import { flushSync } from "react-dom";
import { useEffect, useMemo, useRef, useState, useTransition, type ClipboardEvent, type KeyboardEvent, type ReactNode } from "react";
import { Check, Play, Send } from "lucide-react";
import { buildDeck, wordsFor, type DeckChart, type DeckData, type DeckValue } from "@webdeck/deck";
import { hydrateSlideImages } from "@/lib/pages/slots";
import type { PreviewEdit, Unfit } from "@/components/deck-preview";
import { useLang, useT } from "@/components/i18n";
import { ReportChat } from "@/components/report-chat";
import { SLOW_STEP_MS, SLOW_TURN_MS, type TurnProgress, type TurnStep } from "@/components/turn-status";
import { ReportDataPanel } from "@/components/slides-data-panel";
import { ReportInfo } from "@/components/slides-info";
import { VersionList } from "@/components/slides-menus";
import type { Money, Receipt } from "@/lib/receipt";
import type { VersionRow } from "@/lib/slides/version-list";
import { ShareDialog, type ReportAccess } from "@/components/share-dialog";
import { StudioShell } from "@/components/studio/studio-shell";
import { UndoButtons, WhyNot, whyNone } from "@/components/studio/undo-buttons";
import { useUndoKeys, wayOf } from "@/components/studio/use-undo-keys";
import { Canvas, type PreviewMode } from "@/components/studio/canvas";
import { deleteProject } from "@/components/studio/delete-project";
import { Dialog } from "@/components/studio/dialog";
import { MoneyNote } from "@/components/money-note";
import { SiteProblem } from "@/components/studio/site-problem";
import { CanvasTurn, EmptyCanvas, UnfinishedTurn } from "@/components/studio/canvas-state";
import { heldText, useLock } from "@/components/studio/use-lock";
import { useDraft } from "@/components/studio/use-draft";
import { FitNote, PdfNote } from "@/components/studio/fit-note";
import { useNumbers } from "@/components/studio/use-numbers";
import { NumberNote, SaveNotes } from "@/components/studio/save-notes";
import { ThemeGrid } from "@/components/theme-grid";
import { MoreMenu } from "@/components/studio/more-menu";
import { PanelComposer } from "@/components/studio/panel-composer";
import { AttachmentChips, sourceList, useSources } from "@/components/studio/sources";
import { AskInternal, InternalNotes, useInternalColumns } from "@/components/studio/internal-columns";
import { useFirstTurn } from "@/components/studio/use-first-turn";
import { LeftFiles, useRequest } from "@/components/studio/use-request";
import { useStudioAddress } from "@/components/studio/use-studio-address";
import { mergeAttachments, useTurnStop } from "@/components/studio/use-turn-stop";
import type { InternalColumns } from "@/lib/slides/internal-choice";
import { publishButton, STUDIO_KINDS, type PanelKey } from "@/lib/studio-kinds";
import type { LockView } from "@/lib/pages/lock";
import { can } from "@/lib/slides/permissions-core";
import { beforeComposing, boxNow, boxText, caretAfter, caretSlide, endComposing, startComposing, typeText, type Typed } from "@/lib/slides/text-box";
import { pastePlain } from "@/lib/slides/plain-text";
import type { SlideReplacement } from "@/lib/slides/attempts";
import { slideNow } from "@/lib/slides/merge-draft";
import { addedSlideIndex, insertSlide, moveSlide, removeSlide, reportSlides } from "@/lib/slides/turn";
import { kindOf, type StepKind, type Way } from "@/lib/slides/undo-record";
import { UserError } from "@/lib/errors";
import { savePdf } from "@/lib/slides/pdf-client";
import { markFailedTurns, parseSse, previewMarkdown, slideValueKeys, streamingData } from "@/lib/slides/studio";
import { deleteReport, earlierVersions, restoreSlidesVersion, setReportTheme, submitReport } from "@/app/(admin)/slides/actions";
import { isUnsure, msg, readMessage, sentence, type Message } from "@/lib/i18n/errors";
import { noAnswer } from "@/lib/no-answer";

export type StudioMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  slideIndex: number | null;
  /** That slide's Markdown as this studio sent the request; the server does not keep it. */
  slide?: string;
  attachments: { id: string; name: string }[];
  /** Notes from verification and merging (assistant turns). */
  notices?: string[];
  /** What the turn took from the reader's own balance (assistant turns). */
  receipt?: Receipt;
};

/** Where a chat turn is, in the order the server reports it. */
type TurnPhase =
  | { kind: "start" } | { kind: "reading"; files: string[] } | { kind: "data" }
  | { kind: "slide"; index: number } | { kind: "reply" } | { kind: "saving" };

/** A chat turn in flight: what has streamed so far. */
export type Turn = { slideIndex: number | null; phase: TurnPhase; files: string[]; slides: string[]; replacements: SlideReplacement[]; values: DeckValue[]; charts: DeckChart[]; reply: string };

/** A slide's first heading as plain text, for "just wrote" under the current step; value and chart references become "…". */
const slideHeading = (md: string) => /^#{1,6}\s+(.+)$/m.exec(md)?.[1].replace(/\{\{[^}]*\}\}/g, "…").replace(/[*_`]/g, "").trim();

export type StudioProps = {
  /** `departmentId` is null for slides not filed under a department; those cannot be submitted. */
  deck: {
    id: string; space: string; title: string; theme: string; lang: string; period: string; departmentId: string | null; department: string; owner: string; submitted: boolean;
    customerName: string; customerCountry: string;
  };
  markdown: string;
  /** Stands for `markdown` in a save (markOf), and when the slides or anything about them last changed. */
  mark: string;
  changedAt: string;
  /** The CSS of the deck's theme, so the first render is already styled; other themes are fetched on switch. */
  themeCss: string;
  data: DeckData;
  messages: StudioMessage[];
  /** fileId → name for files still attached to the report (deck_sources). */
  files: Record<string, string>;
  /** imageId → signed `/api/pages/img/[token]` URL for photos stored on this deck. */
  images: Record<string, string>;
  /** fileId → the columns of an attached spreadsheet that look internal; empty for a viewer. */
  internal: Record<string, InternalColumns>;
  /** userId → display name, for manual-edit marks. */
  people: Record<string, string>;
  me: string;
  /** The viewer's level with the company defaults and space ceiling; what the studio enables follows `can()`. */
  access: ReportAccess;
  /** Watermark text over the preview (space or company setting), or null. */
  watermark: { name: string; date: string } | null;
  brand: { primary?: string; secondary?: string };
  /** The newest ones, newest first. */
  versions: VersionRow[];
  /** The version the link opens now; null when there is no link or it is closed. */
  liveVersion: number | null;
  /** The version the slides are at, or were changed by hand from. */
  currentVersion: number | null;
  /** `outdated`: the slides changed since the link was published. */
  publication: { url: string; version: number; outdated: boolean } | null;
  /** What the person may be told about their balance; null while nothing is charged, and for a viewer. */
  money: Money | null;
  /** Whether an AI turn was writing the slides as the page loaded. */
  lock: LockView;
  /** Server-rendered dialogs and the readers panel, for people who may edit; null for viewers. */
  slots: { publish: ReactNode; analytics: ReactNode; languages: ReactNode } | null;
};

const THROTTLE_MS = 150;

/** Puts the caret into a text box, and scrolls the box there: a browser does that for typing only. */
function showCaret(box: HTMLTextAreaElement, caret: number) {
  const text = box.value, room = box.clientHeight;
  // as tall as the text up to the caret
  box.value = text.slice(0, caret);
  const below = box.scrollHeight;
  box.value = text;
  box.setSelectionRange(caret, caret);
  if (below <= room) box.scrollTop = 0;
  else if (below < box.scrollTop + 48 || below > box.scrollTop + room) box.scrollTop = below - room / 2;
}

/**
 * The slides studio: pages and source files on the left, the live slide in the middle, and on the right AI chat, the
 * slide's data, its Markdown and who read it.
 */
export function SlidesStudio(props: StudioProps) {
  const t = useT();
  const { lang } = useLang();
  const { deck, access } = props;
  const ctx = { docDefaults: access.docDefaults, space: access.space };
  const canEdit = can(access.level, "edit", ctx);
  const canDownload = can(access.level, "download", ctx);
  const canManage = can(access.level, "manage", ctx);
  const router = useRouter();
  const [typed, setTyped] = useState<Typed | null>(null);
  const [composing, setComposing] = useState(false);
  /** The server's data a number was edited over; until the page is read again, the link is behind by that edit. */
  const [editedOver, setEditedOver] = useState<DeckData | null>(null);
  const numbers = useNumbers({ deckId: deck.id, userId: props.me, initial: props.data, onSaved: () => setEditedOver(props.data), textSent: () => draft.underWay() });
  const { data, setData } = numbers;
  /** The first of these numbers that a slide has, and that slide; the others hold nothing up. */
  const looseNumber = (text: string, keys: string[]) => {
    if (!keys.length) return null;
    for (const [slide, words] of reportSlides(text).entries()) {
      const found = slideValueKeys(words, data).find(({ key }) => keys.includes(key));
      if (found) return { slide, key: found.key };
    }
    return null;
  };
  /** Whether something on the screen is in no text or number yet: an input method composes it, or it stands in the field of a number the slides have. */
  const isLoose = (text: string) => composing || typed?.composing !== undefined || looseNumber(text, Object.keys(numbers.typed)) !== null;
  const [reveal, setReveal] = useState<{ source: string; slide: number; offset: number } | null>(null);
  const draft = useDraft({
    deckId: deck.id, userId: props.me, canEdit, initial: { markdown: props.markdown, mark: props.mark, changedAt: props.changedAt },
    onBusy: () => void refreshLock(),
    // also under the caret: not every browser takes it out of the page when a button beside the page is pressed
    onKept: (instead) => { if (instead) setReveal(instead); router.refresh(); },
    onMerged: (before, after) => {
      const was = reportSlides(before);
      const is = reportSlides(after);
      const watching = selectedRef.current !== null ? selectedRef.current : panelRef.current === "text" ? 0 : null;
      if (watching !== null && watching < was.length && is.length) {
        const next = slideNow(was, is, watching);
        if (next !== null && next !== watching) {
          selectedRef.current = next;
          setSelected(next);
          setTyped((cur) => (cur && cur.index === watching ? { ...cur, index: next } : cur));
        }
      }
    },
    loose: isLoose,
  });
  const { markdown } = draft;
  const markdownRef = useRef(markdown);
  markdownRef.current = markdown;
  const loose = isLoose(markdown);
  /** The text is saved, and nobody knows whether a number is. */
  const unsureNumber = (draft.state === "idle" || draft.state === "saved") && Object.values(numbers.typed).some((n) => n.error && isUnsure(n.error));
  const [theme, setTheme] = useState({ slug: deck.theme, css: props.themeCss });
  const [messages, setMessages] = useState(props.messages);
  const [turn, setTurn] = useState<Turn | null>(null);
  /** When the turn in flight started and last sent something. */
  const [clock, setClock] = useState({ startedAt: 0, heardAt: 0 });
  const [turnError, setTurnError] = useState<Message | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const [mode, setMode] = useState<PreviewMode>("web");
  /** The slides that do not fit when presented, as the preview last measured them. */
  const [unfit, setUnfit] = useState<Unfit[]>([]);
  const [visit, setVisit] = useState(0);
  const [submitted, setSubmitted] = useState(deck.submitted);
  const { dialog, setDialog, notice, refused: formRefused, panel: askedPanel } = useStudioAddress("slides");
  const [panel, setPanel] = useState<PanelKey>(askedPanel);
  const panelRef = useRef(panel);
  panelRef.current = panel;
  const analyticsRef = useRef<HTMLDivElement>(null);
  const internal = useInternalColumns(deck.id, props.internal);
  const sources = useSources({ deckId: deck.id, space: deck.space, initial: props.files, internal });
  const { files, attachments, setAttachments, upload, uploading, ready } = sources;
  const request = useRequest({ deckId: deck.id, userId: props.me, canEdit, messages, sources });
  const [dragging, setDragging] = useState(false);
  /** A PDF being made, or why the last one was not. */
  const [pdf, setPdf] = useState<"busy" | Message | null>(null);
  /** The slides that took more than one page of the PDF saved last. */
  const [continued, setContinued] = useState<number[]>([]);
  /** Why the last request was not started; the sentence is back in the composer. */
  const [refused, setRefused] = useState<Message | null>(null);
  const abort = useRef<AbortController | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const textBox = useRef<HTMLTextAreaElement>(null);
  const takenFromBox = useRef("");
  /** An input method began over a selection, which its text will take the place of. */
  const overSelection = useRef(false);

  // A turn this studio does not follow (started before a reload, in another window, by a colleague) ended: its result
  // is on the server, and nothing here may be edited until it has arrived.
  const [behind, setBehind] = useState<{ startedAt: number | null } | null>(null);
  const [stopping, setStopping] = useState(false);
  const { lock, setLock, refreshLock } = useLock({
    deckId: deck.id, initial: props.lock, ownTurn: turn !== null || stopping,
    onRead: (next, before) => {
      if (next.state === "free" && before.state !== "free") { setBehind({ startedAt: before.startedAt }); router.refresh(); }
      else if (next.changedAt && next.changedAt > draft.changedAt()) router.refresh();
      if (next.state === "free" && draft.hasUnsaved()) void draft.save();
    },
  });
  const heldBy = turn ? null : heldText(t, lock) ?? (behind ? t("AI 正在写") : null);
  const generating = turn !== null || heldBy !== null;
  const [restoring, setRestoring] = useState(false);
  /** Nothing may be typed now: it would be gone when what the server is making arrives. */
  const locked = generating || restoring;
  /** As above, and also for what somebody has begun to type. A turn of somebody else takes nothing away: the draft puts both together. */
  const replacing = turn !== null || restoring;

  // Text can be edited in place by whoever may edit and may select text in the preview; not while a turn streams.
  const [images, setImages] = useState(props.images);
  useEffect(() => {
    setImages((prev) => ({ ...prev, ...props.images }));
  }, [props.images]);
  const editable = canEdit && canDownload;
  const shownMarkdown = turn ? previewMarkdown(markdown, turn.slides, null, turn.replacements) : markdown;
  const shownData = useMemo(() => (turn ? streamingData(data, turn.values, turn.charts) : data), [turn, data]);
  const build = useMemo(() => {
    try {
      const built = buildDeck(shownMarkdown, { for: "studio", meta: { title: deck.title, lang: deck.lang, theme: theme.slug }, brand: props.brand, data: shownData, fileNames: files, editable: editable && !turn, themeCss: () => theme.css });
      return { ...built, html: hydrateSlideImages(built.html, images), md: shownMarkdown };
    } catch (e) {
      return { html: `<pre>${(e as Error).message}</pre>`, slides: 0, slideTitles: [] as string[], md: shownMarkdown };
    }
  }, [shownMarkdown, shownData, files, images, theme, deck.title, deck.lang, props.brand, editable, turn]);

  // Throttle iframe reloads while slides stream in.
  // The page and what it was built from travel together, so the preview knows what it shows.
  const look = useMemo(() => JSON.stringify([shownData, files, images, theme.slug, props.brand, deck.title, deck.lang, turn !== null]), [shownData, files, images, theme, props.brand, deck.title, deck.lang, turn]);
  const [shown, setShown] = useState({ html: build.html, md: build.md, look });
  const lastSwap = useRef(0);
  useEffect(() => {
    const wait = Math.max(0, THROTTLE_MS - (Date.now() - lastSwap.current));
    const timer = setTimeout(() => { lastSwap.current = Date.now(); setShown({ html: build.html, md: build.md, look }); }, wait);
    return () => clearTimeout(timer);
  }, [build.html, build.md, look]);

  const [serverMessages, setServerMessages] = useState(props.messages);
  if (props.messages !== serverMessages) {
    setServerMessages(props.messages);
    if (behind) {
      setLock(props.lock);
      // still held: this answer was read before the turn ended, or another turn has begun
      if (props.lock.state === "free") {
        setBehind(null);
        setMessages(props.messages);
        setTurnError(null);
      }
    }
  }

  // The page was read from the server again: the draft takes it in, beside what is typed here.
  const arrived = useRef(props.changedAt);
  useEffect(() => {
    if (arrived.current === props.changedAt) return;
    arrived.current = props.changedAt;
    // the draft decides whether this answer is newer than what is known here
    if (draft.arrived({ markdown: props.markdown, mark: props.mark, changedAt: props.changedAt })) setData(props.data);
  });
  // Going back shows the page as the router kept it, however old; the lock's answer says whether there is a newer one.
  useEffect(() => { void refreshLock(); }, [refreshLock]);

  // What reads the slides from the server waits until everything typed is there, and does not go on without it.
  const [blocked, setBlocked] = useState<{ again: () => void } | null>(null);
  const unsavedNumber = looseNumber(markdown, Object.keys(numbers.typed));
  if (blocked && !unsavedNumber && (draft.state === "saved" || draft.state === "idle")) setBlocked(null);
  /** Resolves to whether the server has every word and number typed here. A number it does not have is shown to the person. */
  const allSaved = async () => {
    // the text first: the numbers wait for what is on its way
    const [text, left] = await Promise.all([draft.saved(), numbers.saved()]);
    const number = looseNumber(markdown, left);
    if (number) { setSelected(number.slide); setPanel("data"); }
    if (text && !number) setBlocked(null);
    return text && !number;
  };
  const whenSaved = async (run: () => void) => {
    const ok = await allSaved();
    if (ok) run(); else setBlocked({ again: () => void whenSaved(run) });
  };
  const [opening, startOpening] = useTransition();
  // the dialog, which the server renders, must describe the slides it publishes
  const openPublish = () => whenSaved(() => startOpening(() => { router.refresh(); setDialog("publish"); }));
  const present = () => {
    const url = `/api/decks/${deck.id}/preview?mode=present`;
    if (!draft.hasUnsaved() && !numbers.hasUnsaved()) { setBlocked(null); window.open(url, "_blank", "noopener"); return; }
    // opened in the click: a browser blocks a window that comes later
    const win = window.open("", "_blank");
    void allSaved().then((ok) => {
      if (!ok) setBlocked({ again: present });
      if (!ok || !win) { win?.close(); return; }
      win.opener = null;
      win.location.replace(url);
    });
  };
  useEffect(() => () => abort.current?.abort(), []);
  const slides = reportSlides(shownMarkdown);
  const current = selected !== null && selected < build.slides ? selected : null;
  const target = current ?? 0;
  const tooBig = unfit.filter((u) => u.slide <= build.slides);

  // The readers panel is server-rendered; mark the selected page's dwell row in it.
  useEffect(() => {
    const root = analyticsRef.current;
    if (!root || panel !== "analytics") return;
    root.querySelectorAll("[data-slide]").forEach((el) => el.removeAttribute("aria-current"));
    if (current === null) return;
    const row = root.querySelector(`[data-slide="${current + 1}"]`);
    row?.setAttribute("aria-current", "true");
    row?.scrollIntoView({ block: "nearest" });
  }, [current, panel]);

  const selectCaret = (box: Typed, caret: number) => {
    const at = caretSlide(box, caret);
    if (at !== target) setSelected(at);
  };
  const intoSlides = (box: HTMLTextAreaElement, next: { typed: Typed; markdown: string; over?: string }, kind: StepKind) => {
    setTyped(next.typed);
    draft.ownEdit(next.markdown, { kind, box: { before: beforeComposing(boxNow(typed, slides, target)), now: next.typed.text } }, next.over ?? markdown);
    selectCaret(next.typed, box.selectionStart);
  };
  const editSlide = (box: HTMLTextAreaElement, { isComposing, inputType = "", data }: InputEvent) => {
    const was = boxText(typed, slides, target);
    // from the browser's menu: it says what is wanted, the text is the studio's
    if (inputType === "historyUndo" || inputType === "historyRedo") move(inputType === "historyUndo" ? "undo" : "redo");
    else if (isComposing) setTyped({ ...(typed?.composing === undefined ? startComposing(markdown, typed, target) : typed), text: box.value });
    else intoSlides(box, typeText(markdown, typed, target, box.value), kindOf(inputType, !!data && box.value.length - was.length !== data.length));
  };
  const composed = (box: HTMLTextAreaElement) => {
    if (typed?.composing) intoSlides(box, endComposing({ ...typed, composing: typed.composing }, box.value), kindOf("insertCompositionText", overSelection.current));
  };

  /** The way that was asked for when there was nothing there, and the text it was asked over. */
  const [refusedWay, setRefusedWay] = useState<{ way: Way; over: string } | null>(null);
  const whyNotUndo = (way: Way): string | null => restoring ? t("正在回退，完成后才能撤销或重做。") : generating ? t("AI 正在写，写完才能撤销或重做。")
    : way === "undo" && typed?.composing !== undefined ? null : whyNone(t, way, draft.none(way));
  /** Undo and redo, from wherever they are asked for: one record, so one way through it. False when there is nothing that way; then it says why. */
  const move = (way: Way): boolean => {
    if (whyNotUndo(way) !== null) { setRefusedWay({ way, over: markdown }); return false; }
    setRefusedWay(null);
    // what an input method composes is not in the slides yet
    if (typed?.composing !== undefined) { setTyped(beforeComposing(typed)); return true; }
    const el = textBox.current, inBox = !!el && document.activeElement === el;
    const was = boxText(typed, slides, target);
    const step = draft.move(way, inBox ? typed : null);
    if (!step) return false;
    flushSync(() => {
      setTyped(inBox ? step.typed : null);
      if (step.slide === null) return;
      setSelected(step.slide);
      setReveal({ source: step.record.text, slide: step.slide, offset: step.offset });
    });
    if (inBox) showCaret(el, caretAfter(step.slide === null || step.slide === target ? was : slides[step.slide] ?? "", el.value));
    return true;
  };
  // slides nobody has written yet have nothing to undo; emptied by undo, they can be had again
  const undoable = canEdit && canDownload && (slides.length > 0 || draft.none("undo") === null || draft.none("redo") === null);
  useUndoKeys(move, undoable);
  const keyInBox = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const way = wayOf(e);
    // the browser itself takes back what an input method composes
    if (!way || !canEdit || !canDownload || e.nativeEvent.isComposing || typed?.composing !== undefined) return;
    e.preventDefault();
    move(way);
  };
  /** Puts `text` into the box, the caret at `caret`: one step of its own. */
  const putInBox = (el: HTMLTextAreaElement, { text, caret }: { text: string; caret: number }) => {
    Object.assign(el, { value: text, selectionStart: caret, selectionEnd: caret });
    flushSync(() => intoSlides(el, typeText(markdown, typed, target, text), "whole"));
    el.focus();
    showCaret(el, caret);
  };
  const takeFromBox = ({ currentTarget: el }: ClipboardEvent<HTMLTextAreaElement>) => { takenFromBox.current = el.value.slice(el.selectionStart, el.selectionEnd); };
  /** Text from elsewhere keeps every character, wherever it goes. What was taken from the box has its signs already. */
  const pasteInBox = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget, text = e.clipboardData.getData("text/plain");
    if (el.readOnly || typed?.composing !== undefined || !text.trim() || text.replace(/\r\n?/g, "\n") === takenFromBox.current) return;
    const next = pastePlain(el.value, el.selectionStart, el.selectionEnd, text);
    if (!next) return;
    e.preventDefault();
    putInBox(el, next);
  };
  const writeByHand = (openTools: () => void) => {
    flushSync(() => { setPanel("text"); openTools(); });
    textBox.current?.focus();
  };
  /** The box shows the selected slide as it is saved again once the person is done with it. Another window in front is not that. */
  const leaveBox = (box: HTMLTextAreaElement) => {
    if (document.activeElement === box) return;
    composed(box);
    if (typed?.text === box.value) selectCaret(typed, box.selectionStart);
    setTyped(null);
    draft.leftBox();
  };
  const movePage = (from: number, to: number) => {
    if (locked || from < 0 || from >= slides.length || to < 0 || to >= slides.length || from === to) return;
    setTyped(null);
    draft.ownEdit(moveSlide(markdown, from, to), { kind: "whole" }, markdown);
    if (selected === from) setSelected(to);
    else if (selected !== null) {
      if (from < selected && to >= selected) setSelected(selected - 1);
      else if (from > selected && to <= selected) setSelected(selected + 1);
    }
  };
  const deletePage = (index: number) => {
    if (locked || slides.length < 2 || !window.confirm(t("删除第 {n} 页？", { n: index + 1 }))) return;
    setTyped(null);
    draft.ownEdit(removeSlide(markdown, index), { kind: "whole" }, markdown);
    if (selected === index) setSelected(index > 0 ? index - 1 : 0);
    else if (selected !== null && selected > index) setSelected(selected - 1);
  };
  const addPage = () => {
    if (locked) return;
    const template = lang === "en" ? "## New Slide\n\n" : "## 新页面\n\n";
    setTyped(null);
    const next = slides.length === 0 ? template : insertSlide(markdown, template);
    draft.ownEdit(next, { kind: "whole" }, markdown);
    setSelected(slides.length);
    setVisit((v) => v + 1);
  };
  const editInPreview: PreviewEdit["onSource"] = (next, kind, before) => draft.ownEdit(next, { kind }, before);

  const turnStop = useTurnStop({
    kind: "slides",
    deckId: deck.id,
    userId: props.me,
    canEdit,
    stopping,
    setStopping,
    messages,
    files,
    lock,
    setLock,
    versionId: null,
    getChangedAt: () => draft.changedAt(),
    onNewVersion: () => {},
    setTurnNull: () => setTurn(null),
    setTurnErrorNull: () => setTurnError(null),
    setMessages,
    restoreText: (text) => request.back(text),
    restoreAttachments: (restored) => setAttachments((now) => mergeAttachments(now, restored)),
    chatAbort: abort,
    refresh: () => { setBehind({ startedAt: null }); router.refresh(); },
  });
  const { stoppedNotice, stopFailed, stopTurn } = turnStop;

  async function send(message: string, attachments: { id: string; name: string }[], slideIndex: number | null, replaceId?: string) {
    const before = messages;
    const localId = `local-${Date.now()}`;
    const userMsg: StudioMessage = { id: localId, role: "user", content: message, slideIndex, slide: slideIndex === null ? undefined : slides[slideIndex], attachments };
    // a failed message the server stored is replaced there too, so it does not come back after a reload
    const retryOf = replaceId && !replaceId.startsWith("local-") ? replaceId : null;
    if (!retryOf) request.sending(message, attachments);
    setMessages((ms) => [...ms.filter((m) => m.id !== replaceId), userMsg]);
    setTurn({ slideIndex, phase: { kind: "start" }, files: attachments.map((a) => a.name).filter(Boolean), slides: [], replacements: [], values: [], charts: [], reply: "" });
    setTurnError(null);
    const entry = turnStop.beginTurn({ message, attachments, before, preStart: true });
    const startedAt = Date.now();
    setClock({ startedAt, heardAt: startedAt });
    // the turn starts from what the server has; words and numbers typed a moment ago must be there first
    const savedOk = await allSaved();
    if (!turnStop.isActive(entry)) return;
    if (!savedOk) {
      turnStop.finishTurn(entry);
      setMessages(before);
      if (!replaceId) {
        request.back(message);
        setAttachments((now) => mergeAttachments(now, attachments));
      }
      setBlocked({ again: () => { if (!replaceId) { request.take(message); sources.sent(); } void send(message, attachments, slideIndex, replaceId); } });
      return;
    }
    turnStop.markStarted(entry);
    setRefused(null);
    const ctrl = new AbortController();
    abort.current = ctrl;
    let finished = false;
    let stored = false;
    let reply = "";
    let failure: Message | null = null;
    const streamedSlides: string[] = [];
    const streamedReplacements: SlideReplacement[] = [];
    try {
      const res = await fetch(`/api/slides/${deck.id}/chat`, {
        method: "POST", headers: { "content-type": "application/json" }, signal: ctrl.signal,
        body: JSON.stringify({ message, slideIndex, attachments: attachments.map((a) => a.id), retryOf, mark: slideIndex === null ? null : draft.mark() }),
      });
      if (res.status === 409) {
        // someone took the page first; nothing was stored, so the sentence goes back into the composer
        const { error, gone = [] } = await res.json().catch(() => ({})) as { error?: unknown; gone?: string[] };
        const why = readMessage(error);
        if (gone.length) sources.gone(gone, why);
        if (why.code === "slides.changed") setRefused(why);
        void refreshLock();
        if (turnStop.onChatRejected(entry)) return;
        setMessages(before);
        request.back(message);
        setAttachments((now) => mergeAttachments(now, attachments));
        return;
      }
      if (!res.ok || !res.body) {
        if (turnStop.onChatRejected(entry)) return;
        throw new UserError(res.status === 403 ? msg("turn.forbidden") : msg("turn.request", { status: res.status }));
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const parsed = parseSse(buf + value);
        buf = parsed.rest;
        if (parsed.events.length) setClock({ startedAt, heardAt: Date.now() });
        for (const ev of parsed.events) {
          const payload = JSON.parse(ev.data);
          if (ev.event === "turn") {
            stored = true;
            request.arrived(message);
            setMessages((ms) => ms.map((m) => (m.id === localId ? { ...m, id: payload.messageId } : m)));
            setTurn((x) => x && { ...x, phase: { kind: "reading", files: x.files } });
            if (typeof payload.token === "string") turnStop.onTurnToken(entry, payload.token, typeof payload.messageId === "string" ? payload.messageId : undefined);
          } else if (ev.event === "writing") {
            const phase: TurnPhase = payload.part === "slide" ? { kind: "slide", index: payload.index } : { kind: payload.part === "data" ? "data" : "reply" };
            setTurn((x) => x && { ...x, phase });
          } else if (ev.event === "saving") setTurn((x) => x && { ...x, phase: { kind: "saving" } });
          else if (ev.event === "data") setTurn((x) => x && { ...x, values: [...x.values, ...payload.values], charts: [...x.charts, ...payload.charts] });
          else if (ev.event === "slide") {
            if (typeof payload.replace === "number") streamedReplacements.push({ index: payload.replace, markdown: payload.markdown });
            else streamedSlides.push(payload.markdown);
            setTurn((x) => x && (typeof payload.replace === "number"
              ? { ...x, replacements: [...x.replacements, { index: payload.replace, markdown: payload.markdown }] }
              : { ...x, slides: [...x.slides, payload.markdown] }));
          }
          else if (ev.event === "reply") { reply = payload.text; setTurn((x) => x && { ...x, reply }); }
          else if (ev.event === "stopped") {
            finished = true;
            turnStop.onServerStopped(entry);
          } else if (ev.event === "error") {
            turnStop.onTurnTerminal();
            failure = readMessage(payload.message);
            ctrl.abort();
            throw new UserError(failure);
          } else if (ev.event === "answered") {
            finished = true;
            turnStop.onTurnTerminal();
            setMessages((ms) => [...ms, { id: `local-${Date.now()}-a`, role: "assistant", content: reply, slideIndex, attachments: [] }]);
          } else if (ev.event === "done") {
            finished = true;
            turnStop.onTurnTerminal();
            if (payload.images) setImages((prev) => ({ ...prev, ...payload.images }));
            const was = reportSlides(markdownRef.current);
            const is = reportSlides(payload.markdown);
            const aiAdded = streamedReplacements.length > 0
              ? streamedReplacements.some((r) => reportSlides(r.markdown).length > 1)
              : streamedSlides.length === 0 || streamedSlides.length > was.length;
            const added = aiAdded ? addedSlideIndex(was, is) : null;
            draft.replaced(payload.markdown, payload.mark, "ai");
            setData(payload.data);
            if (added !== null) {
              setSelected(added);
              setVisit((v) => v + 1);
            } else {
              const watching = selectedRef.current;
              if (watching !== null && watching < was.length && is.length) {
                const next = slideNow(was, is, watching);
                if (next !== null && next !== watching) setSelected(next);
              }
            }
            setMessages((ms) => [...ms, { id: `local-${Date.now()}-a`, role: "assistant", content: reply, slideIndex, attachments: [], notices: payload.notices, receipt: payload.receipt ?? undefined }]);
            router.refresh(); // version list and link status
          }
        }
      }
      if (!finished) throw new UserError(msg("turn.connection"));
    } catch (e) {
      if (!turnStop.isActive(entry)) return;
      // an abort we started on a model error still reports that error; an abort on unmount reports nothing
      if (failure) {
        setTurnError(failure);
        if (failure.code === "balance.low") router.refresh(); // the balance shown is from before
      }
      // If user clicked Stop before token arrived and POST /chat dropped, probe GET /lock instead of guessing.
      else if (!ctrl.signal.aborted && turnStop.onChatConnectionLost(entry)) return;
      // the connection broke, not the turn: it goes on, or has ended, on the server, so wait for it like after a reload
      else if (stored && !ctrl.signal.aborted) setLock({ state: "mine", elapsedMs: Date.now() - startedAt, ...(entry.token ? { token: entry.token } : {}), versionId: null });
      else if (!ctrl.signal.aborted) setTurnError(e instanceof UserError ? e.said : msg("turn.connection"));
    } finally {
      turnStop.finishTurn(entry);
    }
  }

  const canStop = canEdit && (turn !== null || lock.state === "mine");

  // The composer on /home leaves its sentence and files for the first turn.
  const { asking, start } = useFirstTurn({
    deckId: deck.id, userId: props.me, begun: props.messages.length > 0, internal, still: sources.still, onLost: setAttachments,
    send: (first) => void send(first.message, first.attachments, null),
  });

  // The new theme shows only once its CSS has arrived; if that or saving it fails, the old theme stays.
  const changeTheme = async (slug: string) => {
    const prev = theme;
    try {
      const res = await fetch(`/api/themes/${encodeURIComponent(slug)}`);
      if (!res.ok) return;
      setTheme({ slug, css: await res.text() });
    } catch { return; }
    try { await setReportTheme(deck.id, slug); } catch { setTheme(prev); }
  };

  const submit = async () => {
    await whenSaved(async () => { try { await submitReport(deck.id); setSubmitted(true); } catch { /* stays a draft */ } });
  };

  const sendComposer = () => {
    // files alone are a request too: the sentence nobody typed is filled in
    const message = request.text.trim() || (ready.length ? t(hasContent ? "用上这些文件，更新这份幻灯片" : "根据这些文件做一份幻灯片") : "");
    if (!canEdit || generating || stopping || uploading || !message) return;
    void send(message, ready, current);
    request.setText("");
    sources.sent();
  };

  const remove = () => deleteProject({ t, lang, question: t("删除后无法恢复，对外链接也会失效。确定删除这份幻灯片？"), run: () => deleteReport(deck.id) });

  const [withSources, setWithSources] = useState(false);
  /** The version restored last here, the one it was made into, and the one that holds what it replaced. */
  const [restored, setRestored] = useState<{ version: number; now: number; before: number } | null>(null);
  const restore = async (version: number, ask = true) => {
    if (restoring || (ask && !window.confirm(t("把第 {n} 版恢复成最新版本？发布后读者才会看到。", { n: version })))) return;
    setRestoring(true);
    if (!(await allSaved())) {
      setRestoring(false);
      setDialog(null);
      setBlocked({ again: () => void restore(version, ask) });
      return;
    }
    const r = await restoreSlidesVersion(deck.id, version, draft.mark()).catch((e) => ({ ok: false as const, error: noAnswer(e, "step.unknown") }));
    setRestoring(false);
    if (!r.ok) { window.alert(sentence(lang, r.error)); router.refresh(); return; }
    draft.replaced(r.value.markdown, r.value.mark, "restore");
    setData(r.value.data);
    setRestored(r.value.before === null ? null : { version, now: r.value.version, before: r.value.before });
    setDialog(null);
    router.refresh();
  };
  // What the AI replaced here, or the connector meanwhile, is the version right before the current one.
  const [seenVersion, setSeenVersion] = useState(props.currentVersion);
  const beforeAi = props.currentVersion === seenVersion ? undefined : props.versions.find((v) => v.version === (props.currentVersion ?? 0) - 1 && v.note === "kept:before-ai")?.version;
  const justRestored = restored && (props.currentVersion ?? 0) <= restored.now ? restored : null;
  const goBack = justRestored?.before ?? beforeAi;

  const download = () => whenSaved(() => {
    const a = Object.assign(document.createElement("a"), { href: `/api/decks/${deck.id}/preview?download=1${withSources ? "&sources=1" : ""}` });
    document.body.append(a);
    a.click();
    a.remove();
  });
  const exportPdf = async () => {
    setPdf("busy");
    setContinued([]);
    const done = await savePdf(`/api/decks/${deck.id}/pdf${withSources ? "?sources=1" : ""}`);
    setPdf("refused" in done ? done.refused : null);
    if ("continued" in done) setContinued(done.continued);
  };

  const timeline = markFailedTurns(messages);
  const last = timeline.at(-1);
  // not kept with the message: after a reload the balance itself says whether it is still so
  const unfinished = turnError ?? props.money?.short ?? null;
  const retry = (m: StudioMessage) => {
    const i = m.slideIndex;
    // slides come, go and move, so the number alone does not say which one was meant
    if (i !== null && slides[i] === undefined) {
      window.alert(t("现在没有第 {n} 页了，所以没有重试。这条要求已经放进输入框，请选好要改的页再发送。", { n: i + 1 }));
      request.back(m.content);
      return;
    }
    if (i !== null && slides[i] !== m.slide) {
      const title = build.slideTitles[i];
      // the renderer names a slide without a heading after its number
      const ask = title && title !== wordsFor(deck.lang || undefined).slide(i + 1)
        ? t("这条要求当时是改第 {n} 页的，之后页面可能变过。现在的第 {n} 页是「{title}」。就改这一页吗？", { n: i + 1, title })
        : t("这条要求当时是改第 {n} 页的，之后页面可能变过。现在的第 {n} 页没有标题。就改这一页吗？", { n: i + 1 });
      if (!window.confirm(ask)) return;
    }
    void send(m.content, sources.still(m.attachments), i, m.id);
  };
  const hasContent = !!markdown.trim();
  /** On what is grey because there is nothing to show yet. */
  const whyNot = hasContent ? undefined : t("还没有内容。");
  const outdated = !!props.publication && (props.publication.outdated || markdown !== props.markdown || editedOver === props.data);
  const notNow = !hasContent && !props.publication ? t("还没有内容。") : generating ? heldBy ?? t("AI 正在写") : null;
  const publishLabel = t(publishButton("slides", props.publication && { outdated }));
  const kind = STUDIO_KINDS.slides;
  const label = (key: string) => t(kind.more.find((m) => m.key === key)?.label ?? key);

  const moreItems = [
    { key: "share", label: t("分享"), narrow: true, onSelect: () => setDialog("share") },
    ...(deck.departmentId ? [{ key: "submit", label: t(submitted ? "已提交" : "提交"), narrow: true, disabled: submitted || !canEdit || generating || !hasContent, onSelect: () => void submit() }] : []),
    ...(props.slots ? [{ key: "languages", label: label("languages"), onSelect: () => void whenSaved(() => setDialog("languages")) }] : []),
    { key: "versions", label: label("versions"), onSelect: () => setDialog("versions") },
    ...(canDownload && hasContent ? [
      { key: "download", label: label("download"), onSelect: () => void download() },
      { key: "pdf", label: label("pdf"), disabled: pdf === "busy", onSelect: () => void whenSaved(() => void exportPdf()) },
      ...(Object.keys(data.charts).length ? [{ key: "sources", label: t("导出时显示数据来源"), checked: withSources, onSelect: () => setWithSources((v) => !v) }] : []),
    ] : []),
    ...(canEdit ? [{ key: "theme", label: label("theme"), onSelect: () => setDialog("theme") }] : []),
    { key: "info", label: label("info"), onSelect: () => setDialog("info") },
    ...(canManage ? [{ key: "delete", label: label("delete"), danger: true, onSelect: () => void remove() }] : []),
  ];

  const actions = (
    <>
      {draft.state === "failed" ? (
        <button type="button" onClick={() => void draft.save()} className="text-xs font-semibold underline max-sm:hidden">{t(draft.unsure ? "不确定有没有保存" : "保存失败")} · {t(draft.unsure ? "再保存一次" : "重试")}</button>
      ) : (loose || draft.state !== "idle") && (
        <span role="status" className="text-xs text-muted max-sm:hidden">{t(draft.state === "pending" ? "保存中…" : draft.state === "saved" && !loose ? "已保存" : draft.unsure || unsureNumber ? "不确定有没有保存" : "还没保存")}</span>
      )}
      <MoreMenu items={moreItems} />
      <ShareDialog deckId={deck.id} access={access}
        link={{ url: props.publication?.url ?? null, expired: !!props.publication && props.liveVersion === null, notNow, onPublish: () => { setDialog(null); void openPublish(); } }}
        open={dialog === "share"} onOpenChange={(o) => setDialog(o ? "share" : null)} />
      {!deck.departmentId ? null : submitted ? (
        <button type="button" disabled aria-label={t("已提交")} className="btn-ghost h-9 gap-1.5 px-3 max-sm:hidden">
          <Check size={16} /><span>{t("已提交")}</span>
        </button>
      ) : (
        <button type="button" disabled={!canEdit || generating || !hasContent} title={whyNot} onClick={submit} aria-label={t("提交")} className="btn-ghost h-9 gap-1.5 px-3 max-sm:hidden">
          <Check size={16} /><span>{t("提交")}</span>
        </button>
      )}
      <button type="button" disabled={!hasContent} title={whyNot} aria-label={t("放映")} className="btn-ghost h-9 gap-1.5 px-3"
        onClick={present}>
        <Play size={16} /><span className="hidden sm:inline">{t("放映")}</span>
      </button>
      {props.slots && (
        <button type="button" disabled={notNow !== null || opening} title={props.publication ? undefined : whyNot} onClick={() => void openPublish()} aria-label={publishLabel} className={`${props.publication && !outdated ? "btn-ghost" : "btn-primary"} h-9 gap-1.5 px-3`}>
          <Send size={16} /><span className="hidden sm:inline">{publishLabel}</span>
        </button>
      )}
    </>
  );

  const whyRefused = refusedWay && refusedWay.over === markdown ? whyNotUndo(refusedWay.way) : null;
  const undoButtons = undoable ? <UndoButtons why={whyNotUndo} onMove={move} /> : null;
  const notes = [
    whyRefused && <WhyNot key="undo" why={whyRefused} onClose={() => setRefusedWay(null)} />,
    notice && !dialog && <p key="notice" role="status" className="note bg-background">{t(notice.key, notice.vars)}</p>,
    pdf === "busy" && <p key="pdf" role="status" className="note bg-background">{t("正在导出 PDF，通常要几秒，页数多时会久一些…")}</p>,
    continued.length > 0 && <PdfNote key="continued" slides={continued} onClose={() => setContinued([])} />,
    pdf && pdf !== "busy" && (
      <p key="pdf" role="alert" className="note-warn flex flex-wrap items-center gap-x-3 gap-y-2">
        {sentence(lang, pdf)}
        <button type="button" className="btn-ghost h-8 px-3" onClick={() => setPdf(null)}>{t("关闭")}</button>
      </p>
    ),
    (draft.state === "failed" || draft.state === "busy" || draft.state === "conflict") && <SaveNotes key="save" draft={draft} blocked={blocked} />,
    blocked && unsavedNumber && <NumberNote key="number" label={data.values[unsavedNumber.key]?.label || unsavedNumber.key} typed={numbers.typed[unsavedNumber.key]} onAgain={blocked.again} />,
    canEdit && !generating && goBack !== undefined && (
      <p key="replaced" role="status" className="note flex flex-wrap items-center gap-x-3 gap-y-2 bg-background">
        {justRestored
          ? `${t("已回退到第 {n} 版。", { n: justRestored.version })}${lang === "zh" ? "" : " "}${t("回退前的内容是第 {m} 版。", { m: goBack })}`
          : `${t("AI 改写前的内容存成了第 {n} 版。", { n: goBack })}${props.money ? `${lang === "zh" ? "" : " "}${t("回退不退钱。")}` : ""}`}
        <button type="button" className="btn-ghost h-8 px-3" disabled={restoring} onClick={() => void restore(goBack, false)}>{t("回退到第 {n} 版@button", { n: goBack })}</button>
        <button type="button" className="btn-ghost h-8 px-3" onClick={() => { setRestored(null); setSeenVersion(props.currentVersion); }}>{t("关闭")}</button>
      </p>
    ),
    refused && (
      <p key="refused" role="alert" className="note-warn flex flex-wrap items-center gap-x-3 gap-y-2">
        {sentence(lang, refused)}
        <button type="button" className="btn-ghost h-8 px-3" onClick={() => setRefused(null)}>{t("关闭")}</button>
      </p>
    ),
    hasContent && canEdit && !generating && last?.failed && <div key="unfinished" className="note bg-background"><UnfinishedTurn last={last} error={unfinished} onRetry={retry} /></div>,
    canEdit && !generating && tooBig.length > 0 && <FitNote key="fit" slides={tooBig} onGo={(i) => { setSelected(i); setVisit((v) => v + 1); }} />,
  ].filter(Boolean);

  const assets = sourceList({ sources, canEdit, writing: generating, of: "slides" });

  /** Whether the first words can be written now. Words already begun stay in the box when an AI turn of somebody else starts. */
  const canBegin = editable && (!locked || typed !== null);
  const textBody = slides.length === 0 && !canBegin ? (
    <p className="px-4 pt-1 text-sm text-muted">{t("还没有页面")}</p>
  ) : (
    <div className="flex h-full flex-col">
      <div className="@container flex shrink-0 items-center justify-between gap-2 px-4 pb-2">
        <span className="flex items-center gap-2 whitespace-nowrap text-xs text-muted">{t("第 {n} 页", { n: target + 1 })}{undoButtons && <span className="lg:hidden">{undoButtons}</span>}</span>
      </div>
      {whyRefused && <div className="px-4 pb-2 lg:hidden"><WhyNot why={whyRefused} onClose={() => setRefusedWay(null)} /></div>}
      <textarea ref={textBox} value={boxText(typed, slides, target)} onChange={(e) => editSlide(e.target, e.nativeEvent as InputEvent)} onKeyDown={keyInBox}
        onCopy={takeFromBox} onCut={takeFromBox} onPaste={pasteInBox} placeholder={slides.length ? undefined : t("在这里写，或粘贴写好的文字。")}
        onCompositionStart={(e) => { overSelection.current = e.currentTarget.selectionStart !== e.currentTarget.selectionEnd; setTyped(startComposing(markdown, typed, target)); }} onCompositionEnd={(e) => composed(e.currentTarget)} onBlur={(e) => leaveBox(e.currentTarget)}
        readOnly={!editable || replacing || (locked && !typed)} spellCheck={false} aria-label={t("第 {n} 页", { n: target + 1 })}
        className="min-h-[240px] flex-1 resize-none border-y border-line bg-background px-4 py-3 text-sm leading-[1.6] tabular-nums outline-none" />
      <p className="shrink-0 px-4 py-3 text-xs leading-5 text-muted">
        <span className="text-text">---</span> {t("分页")} · <span className="text-text"># {t("标题@mark")}</span> · <span className="text-text">&lt;!-- .class: cover --&gt;</span> {t("封面")} · <span className="text-text">[[待补充: E0 认证]]</span> {t("高亮占位")} · <span className="text-text">{"{{src: 目录.pdf p.12}}"}</span> {t("来源标签")} · <span className="text-text">???</span> {t("之后是备注")}
      </p>
    </div>
  );

  const heldSince = lock.startedAt ?? behind?.startedAt ?? null;
  const progress: TurnProgress | null = turn ? { ...turnStep(turn), startedAt: clock.startedAt, slowAt: clock.heardAt + SLOW_STEP_MS }
    : heldBy !== null ? { title: heldBy, detail: t("写好后会自动显示在这里"), startedAt: heldSince, slowAt: heldSince === null ? Infinity : heldSince + SLOW_TURN_MS } : null;
  function turnStep({ phase, slides, replacements, values, charts }: Turn): TurnStep {
    switch (phase.kind) {
      case "start": return { title: t("开始干活"), detail: t("收到，正在叫醒 AI") };
      case "reading": return { title: t("正在读材料"), detail: phase.files.length ? phase.files.join("、") : t("读你的要求和现有内容") };
      case "data": return { title: t("正在整理数字"), detail: t("从材料里取出要用的数字和图表") };
      case "slide": {
        const doneCount = slides.length + replacements.length;
        const last = replacements.at(-1)?.markdown ?? slides.at(-1);
        const heading = last && slideHeading(last);
        // the slide closed and the model has not started the next part yet
        const finished = doneCount > phase.index;
        return {
          title: finished ? t("已写好 {n} 页", { n: doneCount }) : t(replacements.length ? "正在改第 {n} 页" : "正在写第 {n} 页", { n: phase.index + 1 }),
          detail: heading ? t("刚写完：{title}", { title: heading })
            : values.length || charts.length ? t("已取出 {n} 个数字、{m} 张图表", { n: values.length, m: charts.length }) : undefined,
        };
      }
      case "reply": return { title: t("正在写总结"), detail: t("告诉你改了什么、缺什么") };
      case "saving": return { title: t("正在保存"), detail: t("存成新版本") };
    }
  }

  const panels = [
    {
      key: "ai" as const, label: t(kind.panels[0].label),
      body: <ReportChat canEdit={canEdit} messages={timeline} turnError={turnError} stopped={stoppedNotice} stopFailed={stopFailed}
        hint={t(canEdit ? "把 Word、Excel、PDF 拖到下面，说一句要做什么，比如「明天给老板做 Q3 汇报」。" : "这份幻灯片你只能查看。")}
        status={progress}
        onRetry={retry} />,
    },
    {
      key: "data" as const, label: t(kind.panels[1].label),
      body: current !== null ? (
        <ReportDataPanel index={current} slide={slides[current] ?? ""} data={shownData}
          files={files} people={props.people} canEdit={canEdit && heldBy === null && !restoring}
          typed={numbers.typed} onTyped={numbers.type} onSave={(key, decided) => void numbers.save(key, decided)} />
      ) : (
        <p className="px-4 pt-1 text-sm text-muted">{t("选一页查看它用到的数字")}</p>
      ),
    },
    { key: "text" as const, label: t(kind.panels[2].label), body: textBody },
    ...(props.slots ? [{ key: "analytics" as const, label: t(kind.panels[3].label), body: <div ref={analyticsRef} className="px-4 pb-4 pt-1">{props.slots.analytics}</div> }] : []),
  ];

  const chips = <>
    <InternalNotes files={files} internal={internal} disabled={generating || heldBy !== null || asking !== null} />
    <LeftFiles request={request} />
    <AttachmentChips sources={sources} writing={generating} of="slides" />
    <MoneyNote money={props.money} has={hasContent ? "slides" : null} />
  </>;

  const composer = (
    <div className={`rounded-[28px] ${dragging ? "bg-surface" : ""}`}
      onDragOver={(e) => { if (!canEdit) return; e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => { if (!canEdit) return; e.preventDefault(); setDragging(false); if (e.dataTransfer.files.length) void upload(e.dataTransfer.files); }}>
      <PanelComposer value={request.text} onChange={request.setText} onSubmit={sendComposer} onStop={canStop ? () => void stopTurn() : undefined} stopping={stopping} disabled={!canEdit || heldBy !== null || asking !== null} busy={generating || uploading}
        placeholder={t("说一句话让 AI 改，或拖入文件…")}
        selectedLabel={heldBy} onClearSelected={undefined}
        onFiles={(f) => void upload(f)} attachments={chips} box={box} sendEmpty={attachments.some((a) => a.status === "ready")} />
    </div>
  );

  return (
    <>
      <p role="status" className="sr-only">{whyRefused}</p>
      <StudioShell
        back={{ href: "/home", label: t("工程") }}
        title={deck.title}
        subtitle={[deck.customerName, deck.department, deck.period].filter(Boolean).join(" · ")}
        actions={actions}
        pages={{
          titles: build.slideTitles,
          current,
          onSelect: setSelected,
          actions: editable && heldBy === null ? { disabled: locked, onMove: movePage, onDelete: deletePage, onAdd: addPage } : undefined,
        }}
        assets={assets}
        canvas={(openTools) =>
          <Canvas html={shown.html} mode={mode} onMode={setMode} tools={undoButtons} current={current} total={build.slides} onSelect={setSelected}
            notes={<>
              {progress && build.slides > 0 && <CanvasTurn turn={progress} />}
              {notes.length > 0 && <div className="flex shrink-0 flex-col gap-2 px-4 pt-3">{notes}</div>}
            </>}
            viewOnly={!canDownload} watermark={props.watermark}
            edit={editable ? { source: shown.md, latest: shownMarkdown, look: shown.look, onSource: editInPreview, busy: (is) => setComposing(is === "composing"), locked, replacing, undo: () => move("undo"), redo: () => move("redo"), reveal, save: () => void draft.save(), data: () => setPanel("data") } : undefined}
            empty={build.slides ? undefined : (
              asking && canEdit ? <AskInternal turn={asking} internal={internal} onStart={(include) => void start(include)} />
                : <EmptyCanvas status={progress} last={last} error={unfinished} canEdit={canEdit} onRetry={retry} onWrite={canBegin ? () => writeByHand(openTools) : undefined} />
            )} onFit={canEdit && !generating ? setUnfit : undefined} visit={visit} />
        }
        panels={panels}
        panel={panel}
        onPanel={setPanel}
        composer={canEdit ? composer : undefined}
      />
      <SiteProblem error={turnError} box={box} />

      {props.slots && <>
        <Dialog open={dialog === "publish"} onClose={() => setDialog(null)} title={t("发布与分享")}>
          {formRefused && <p className="note-warn mx-5 mt-5">{sentence(lang, formRefused)}</p>}
          {props.slots.publish}
        </Dialog>
        <Dialog open={dialog === "languages"} onClose={() => setDialog(null)} title={label("languages")}>{props.slots.languages}</Dialog>
      </>}

      <Dialog open={dialog === "versions"} onClose={() => setDialog(null)} title={label("versions")}>
        <VersionList versions={props.versions} earlier={(before) => earlierVersions(deck.id, before)} current={props.currentVersion} live={props.liveVersion} restore={canEdit ? (v) => void restore(v.version) : undefined} busy={restoring || generating} paid={props.money !== null} />
      </Dialog>

      <Dialog open={dialog === "theme"} onClose={() => setDialog(null)} title={label("theme")}>
        <ThemeGrid value={theme.slug} disabled={!canEdit} brand={props.brand}
          onPick={(slug) => { setDialog(null); if (slug !== theme.slug) void changeTheme(slug); }} />
      </Dialog>

      <Dialog open={dialog === "info"} onClose={() => setDialog(null)} title={label("info")}>
        <ReportInfo deck={deck} canEdit={canEdit} canManage={canManage} onSaved={() => setDialog(null)} />
      </Dialog>
    </>
  );
}
