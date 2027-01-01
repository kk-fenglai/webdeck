// Editing text in place inside the studio preview's iframe. The pure half is lib/inline-edit.ts.
import { kindOf, type StepKind } from "@/lib/slides/undo-record";
import { applySplice, change, inlineMarkdown, insertAfter, isPlainInline, removeBlock, shiftRange, type Splice } from "@/lib/inline-edit";

/** What is going on in the page: a block has the caret, or an input method composes in it, which is not in the source yet. */
export type Busy = "writing" | "composing" | null;
export type EditedPage = {
  /** Shows `source`, which `html` was built from, in place of `shown`, when they differ only in the block with the caret. The caret stays where it was in the text. "later": something was typed since `shown`, so a newer source is on its way. */
  take: (shown: string, source: string, html: string) => "taken" | "elsewhere" | "later";
};
export type Editing = {
  /** The deck source the loaded page was built from. */
  md: string;
  /** False while editing is locked (a view-only member, AI at work). */
  enabled: () => boolean;
  /** The source after an edit, which the page already shows, and before it. */
  emit: (md: string, kind: StepKind, before: string) => void;
  /** Hears when somebody begins and stops to type in the page. */
  busy: (busy: Busy) => void;
  /** False when there is nothing to undo or redo. */
  undo: () => boolean;
  redo: () => boolean;
  save: () => void;
  /** A number or a chart that comes from the deck's data was clicked; those are changed in the data, not in the text. */
  data?: () => void;
  labels: { bold: string; link: string; apply: string };
};

const BLOCK = "[data-wd-at],[data-wd-new]";
// zero-width space; inlineMarkdown drops it
const HOLD = "\u200b";
const STYLE = `
html.wd-can-edit [data-wd-at]{cursor:text}
html.wd-can-edit [data-wd-at]:hover{outline:1px dashed color-mix(in srgb,currentColor 40%,transparent);outline-offset:4px}
[data-wd-at][contenteditable],[data-wd-new][contenteditable]{outline:1.5px solid color-mix(in srgb,currentColor 70%,transparent)!important;outline-offset:4px;border-radius:2px}
li>span[data-wd-at]:empty,li>span[data-wd-new]:empty{display:inline-block;min-width:1ch;min-height:1em;vertical-align:top}
p[data-wd-new]:empty{min-height:1em}
.wd-edit-bar{position:absolute;z-index:2147483000;display:none;gap:2px;padding:4px;border-radius:999px;background:#191919;color:#fff;font:600 14px/1 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.25)}
.wd-edit-bar.wd-on{display:flex}
.wd-edit-bar button{all:unset;cursor:pointer;padding:8px 12px;border-radius:999px}
.wd-edit-bar button:hover{background:#3a3a3a}
.wd-edit-bar input{all:unset;width:220px;padding:6px 10px;font-weight:400;color:#fff}
.wd-edit-bar input::placeholder{color:#9a9a9a}
@media (pointer:coarse){.wd-edit-bar input{font-size:16px}}
@media print{.wd-edit-bar{display:none!important}}
`;

/** Makes the marked blocks of a loaded editable deck editable in place. Lives as long as the page does. */
export function attachEditing(win: Window, o: Editing): EditedPage {
  const doc = win.document;
  let md = o.md;
  // a block added with Enter is written to the source once it has text; until then it remembers the block it follows
  const follows = new WeakMap<HTMLElement, HTMLElement>();

  doc.head.appendChild(Object.assign(doc.createElement("style"), { textContent: STYLE }));
  for (const el of doc.querySelectorAll<HTMLElement>("[data-wd-at]")) if (!isPlainInline(el)) el.removeAttribute("data-wd-at");

  const blockOf = (node: Node | null) => (node?.nodeType === 1 ? (node as Element) : node?.parentElement)?.closest<HTMLElement>(BLOCK) ?? null;
  const rangeOf = (el: HTMLElement) => el.dataset.wdAt?.split(":").map(Number) as [number, number] | undefined;
  const setRange = (el: HTMLElement, start: number, end: number) => { el.dataset.wdAt = `${start}:${end}`; };
  const isCell = (el: HTMLElement) => el.tagName === "TD" || el.tagName === "TH";
  /** The element that goes when the block goes: the list item around an item's text, else the block itself. */
  const shell = (el: HTMLElement) => (el.tagName === "SPAN" ? el.closest("li") ?? el : el);

  const splice = (s: Splice, edited?: HTMLElement) => {
    md = applySplice(md, s);
    for (const el of doc.querySelectorAll<HTMLElement>("[data-wd-at]")) {
      if (el === edited) continue;
      const moved = shiftRange(rangeOf(el)!, s);
      if (moved) setRange(el, ...moved); else el.removeAttribute("data-wd-at");
    }
  };
  const apply = (s: Splice, kind: StepKind, edited?: HTMLElement) => {
    const before = md;
    splice(s, edited);
    o.emit(md, kind, before);
  };

  const commit = (el: HTMLElement, kind: StepKind = "typing") => {
    const text = inlineMarkdown(el, isCell(el));
    const range = rangeOf(el);
    if (range) {
      if (text === md.slice(...range)) return;
      setRange(el, range[0], range[0] + text.length);
      apply({ start: range[0], end: range[1], text }, kind, el);
      return;
    }
    const before = follows.get(el);
    const after = before && rangeOf(before);
    if (!text || !after) return;
    const { splice: added, at } = insertAfter(md, after[0], after[1], text);
    el.removeAttribute("data-wd-new");
    setRange(el, at, at + text.length);
    apply(added, kind, el);
  };

  const caret = (el: HTMLElement, atEnd: boolean) => {
    const range = doc.createRange();
    range.selectNodeContents(el);
    range.collapse(!atEnd);
    const sel = win.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  };
  const open = (el: HTMLElement) => {
    if (el.isContentEditable) return;
    el.setAttribute("contenteditable", "plaintext-only");
    // browsers without plaintext-only fall back to rich editing; paste is cleaned below either way
    if (!el.isContentEditable) el.setAttribute("contenteditable", "true");
    holdCaret(el);
  };
  const holdCaret = (el: HTMLElement) => {
    for (const mark of el.querySelectorAll("[data-wd-raw]")) {
      mark.setAttribute("contenteditable", "false");
      // the caret needs text to stand in on both sides of a mark, also at the ends of the block
      if (mark.previousSibling?.nodeType !== 3) mark.before(doc.createTextNode(HOLD));
      if (mark.nextSibling?.nodeType !== 3) mark.after(doc.createTextNode(HOLD));
    }
  };
  const focus = (el: HTMLElement, atEnd: boolean) => { open(el); el.focus(); caret(el, atEnd); };

  let leaving: HTMLElement | null = null;
  const remove = (el: HTMLElement, focusPrevious: boolean) => {
    const item = shell(el);
    if (isCell(el) || item.querySelector("ul,ol")) return;
    const section = el.closest("section");
    const blocks = section ? Array.from(section.querySelectorAll<HTMLElement>(BLOCK)) : [];
    const previous = blocks[blocks.indexOf(el) - 1];
    const range = rangeOf(el);
    const list = item.tagName === "LI" ? item.parentElement : null;
    // taking the focused block out of the page fires focusout while it is still there
    leaving = el;
    item.remove();
    leaving = null;
    if (list && !list.children.length) list.remove();
    if (range) apply(removeBlock(md, ...range), "typing");
    if (focusPrevious && previous?.isConnected) focus(previous, true);
    // not every browser says so when the block with the caret is taken out
    if (focusPrevious) tell(doc.activeElement);
  };

  const split = (el: HTMLElement) => {
    const sel = win.getSelection();
    const item = shell(el);
    if (isCell(el) || !sel?.rangeCount || item.querySelector("ul,ol")) return;
    // Enter on an empty block leaves it; the block then goes away like any block left empty
    if (!inlineMarkdown(el)) { el.blur(); return; }
    const tail = doc.createRange();
    tail.selectNodeContents(el);
    tail.setStart(sel.focusNode ?? el, sel.focusNode ? sel.focusOffset : 0);
    const rest = tail.extractContents();
    const next = doc.createElement(item === el ? "p" : "span");
    next.setAttribute("data-wd-new", "");
    next.append(rest);
    if (item === el) el.after(next);
    else {
      const li = item.cloneNode(false) as HTMLElement;
      li.append(next);
      item.after(li);
    }
    follows.set(next, el);
    commit(el);
    commit(next);
    focus(next, false);
  };

  // ---- formatting bar ----
  const bar = doc.body.appendChild(Object.assign(doc.createElement("div"), { className: "wd-edit-bar" }));
  const bold = bar.appendChild(Object.assign(doc.createElement("button"), { type: "button", textContent: o.labels.bold }));
  const link = bar.appendChild(Object.assign(doc.createElement("button"), { type: "button", textContent: o.labels.link }));
  const url = bar.appendChild(Object.assign(doc.createElement("input"), { type: "url", placeholder: "https://", hidden: true }));
  const ok = bar.appendChild(Object.assign(doc.createElement("button"), { type: "button", textContent: o.labels.apply, hidden: true }));
  let picked: Range | null = null;
  const hideBar = () => { bar.classList.remove("wd-on"); url.hidden = ok.hidden = true; bold.hidden = link.hidden = false; picked = null; };
  const selection = () => {
    const sel = win.getSelection();
    if (!sel?.rangeCount || sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    const el = blockOf(range.commonAncestorContainer);
    return el?.isContentEditable ? { el, range } : null;
  };
  /** Wraps the selection in `tag`, or unwraps it when it already sits inside one. */
  const format = (range: Range, tag: "strong" | "a", href?: string) => {
    const el = blockOf(range.commonAncestorContainer);
    if (!el) return;
    const start = range.startContainer.nodeType === 1 ? (range.startContainer as Element) : range.startContainer.parentElement;
    const inside = start?.closest(tag);
    if (inside && el.contains(inside) && !href) inside.replaceWith(...Array.from(inside.childNodes));
    else {
      const wrapper = doc.createElement(tag);
      if (href) wrapper.setAttribute("href", href);
      // a selection that cuts through another element cannot be wrapped; leave it alone
      try { range.surroundContents(wrapper); } catch { return; }
    }
    commit(el, "whole");
  };
  doc.addEventListener("selectionchange", () => {
    if (doc.activeElement === url) return;
    // a caret cannot type inside a mark; put it right after
    const sel = win.getSelection();
    const anchor = sel?.isCollapsed ? sel.anchorNode : null;
    const mark = (anchor?.nodeType === 1 ? (anchor as Element) : anchor?.parentElement)?.closest("[data-wd-raw]");
    if (mark && blockOf(mark)?.isContentEditable) { sel?.collapse(mark.nextSibling, mark.nextSibling?.nodeType === 3 ? Math.min(1, mark.nextSibling.textContent?.length ?? 0) : 0); return; }
    const now = selection();
    if (!now) { hideBar(); return; }
    const box = now.range.getBoundingClientRect();
    bar.classList.add("wd-on");
    bar.style.left = `${Math.max(8, box.left + win.scrollX)}px`;
    bar.style.top = `${Math.max(8, box.top + win.scrollY - 48)}px`;
  });
  // keep the selection while the bar is pressed
  bar.addEventListener("mousedown", (e) => { if (e.target !== url) e.preventDefault(); });
  bold.addEventListener("click", () => { const now = selection(); if (now) format(now.range, "strong"); });
  link.addEventListener("click", () => {
    const now = selection();
    if (!now) return;
    picked = now.range.cloneRange();
    bold.hidden = link.hidden = true;
    url.hidden = ok.hidden = false;
    url.value = "";
    url.focus();
  });
  const applyLink = () => {
    const href = url.value.trim();
    if (picked && /^(https?:\/\/|mailto:)\S+$/.test(href)) format(picked, "a", href);
    hideBar();
  };
  ok.addEventListener("click", applyLink);
  url.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") applyLink(); if (e.key === "Escape") hideBar(); });

  // ---- events ----
  let composing = false;
  const tell = (at: Element | null) => o.busy(composing ? "composing" : at && (bar.contains(at) || blockOf(at)) ? "writing" : null);
  doc.addEventListener("focusin", (e) => tell(e.target as Element));
  win.addEventListener("mouseover", () => doc.documentElement.classList.toggle("wd-can-edit", o.enabled()), true);
  win.addEventListener("pointerdown", (e) => {
    const el = blockOf(e.target as Node);
    if (!el || !o.enabled() || bar.contains(e.target as Node)) return;
    open(el);
    // the caret comes a moment after the finger, and the page has to be there still
    tell(el);
  }, true);
  win.addEventListener("click", (e) => {
    const target = e.target as Element;
    if (o.enabled() && target.closest?.(".wd-v[data-key],.wd-chart")) o.data?.();
    const el = blockOf(target);
    if (!el?.isContentEditable) return;
    if (doc.activeElement !== el) el.focus();
    // a placeholder is replaced as a whole: select it, so the next key types over it
    const todo = target.closest?.(".wd-todo[data-wd-raw]");
    if (todo) {
      const range = doc.createRange();
      range.selectNode(todo);
      const sel = win.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
  }, true);
  for (const type of ["click", "pointercancel", "contextmenu"]) win.addEventListener(type, () => tell(doc.activeElement), true);
  win.addEventListener("pointerup", (e) => { if (e.pointerType === "mouse") tell(doc.activeElement); }, true);
  let replaces = false, pasting = false, composedOver = false;
  doc.addEventListener("beforeinput", (e) => {
    const el = blockOf(e.target as Node);
    if (!el) return;
    replaces = !win.getSelection()?.isCollapsed;
    if (e.inputType === "insertParagraph" || e.inputType === "insertLineBreak") { e.preventDefault(); split(el); }
    else if (e.inputType === "deleteContentBackward" && !inlineMarkdown(el)) { e.preventDefault(); remove(el, true); }
    else if (e.inputType.startsWith("format")) e.preventDefault();
    else if (e.inputType === "insertFromPaste" && el.getAttribute("contenteditable") === "true") {
      e.preventDefault();
      pasting = true;
      doc.execCommand("insertText", false, (e.dataTransfer?.getData("text/plain") ?? "").replace(/\s*\n\s*/g, " "));
      pasting = false;
    }
  });
  doc.addEventListener("input", (e) => {
    const el = blockOf(e.target as Node), { isComposing, inputType } = e as InputEvent;
    if (!el || isComposing) return;
    // from the browser's menu: the studio's own step takes its place, and the page is built again from that
    if ((inputType === "historyUndo" && o.undo()) || (inputType === "historyRedo" && o.redo())) return;
    commit(el, pasting ? "whole" : kindOf(inputType, replaces));
  });
  doc.addEventListener("compositionstart", () => { composing = true; tell(doc.activeElement); composedOver = !win.getSelection()?.isCollapsed; });
  doc.addEventListener("compositionend", (e) => { const el = blockOf(e.target as Node); composing = false; if (el) commit(el, kindOf("insertCompositionText", composedOver)); tell(doc.activeElement); });
  doc.addEventListener("focusout", (e) => {
    const el = blockOf(e.target as Node);
    // in another window or tab: the caret is here again when the person comes back
    if (el && doc.activeElement === el && !win.parent.document.hasFocus()) return;
    tell(e.relatedTarget as Element | null);
    if (!el || e.target !== el || el === leaving) return;
    el.removeAttribute("contenteditable");
    if (!inlineMarkdown(el, isCell(el)) && el.isConnected) remove(el, false);
  });
  win.addEventListener("keydown", (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    // the browser itself takes back what an input method composes
    if ((key === "z" || key === "y") && e.isComposing) return;
    if (key === "z" || key === "y") { e.preventDefault(); if (key === "y" || e.shiftKey) o.redo(); else o.undo(); }
    else if (key === "s") { e.preventDefault(); o.save(); }
    else if (key === "b") { e.preventDefault(); const now = selection(); if (now) format(now.range, "strong"); }
  }, true);

  const take: EditedPage["take"] = (shown, source, html) => {
    if (md !== shown || composing) return "later";
    const el = blockOf(doc.activeElement), range = el && rangeOf(el), sel = win.getSelection();
    if (!range || !sel?.focusNode) return "elsewhere";
    const [start, end] = range, to = end + source.length - md.length;
    if (to < start || md.slice(0, start) !== source.slice(0, start) || md.slice(end) !== source.slice(to)) return "elsewhere";
    const built = Object.assign(doc.createElement("template"), { innerHTML: html }).content.querySelector(`[data-wd-at="${start}:${to}"]`);
    if (!built || !isPlainInline(built)) return "elsewhere";
    const upToCaret = doc.createRange();
    upToCaret.setStart(el, 0);
    upToCaret.setEnd(sel.focusNode, sel.focusOffset);
    const was = el.textContent ?? "", caretWas = upToCaret.toString().length;
    el.replaceChildren(...Array.from(built.childNodes, (node) => doc.importNode(node, true)));
    // the source has no space at the end of a block, and the next word may be on its way
    const room = /\s*$/.exec(was)![0];
    if (room && !/\s$/.test(el.textContent ?? "")) el.append(room);
    holdCaret(el);
    const made = change(was, el.textContent ?? "");
    let left = caretWas < made.start ? caretWas : made.start + made.text.length + Math.max(0, caretWas - made.end);
    const texts = doc.createTreeWalker(el, 4);
    let text = texts.nextNode();
    while (text && left > (text.textContent ?? "").length) { left -= (text.textContent ?? "").length; text = texts.nextNode(); }
    sel.collapse(text ?? el, text ? left : 0);
    setRange(el, start, to);
    splice({ start, end, text: source.slice(start, to) }, el);
    return "taken";
  };
  return { take };
}
