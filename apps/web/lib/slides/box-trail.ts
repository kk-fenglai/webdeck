// What the text panel's box can take back once the browser cannot. WebKit empties its undo of the whole page, text boxes
// included, each time a frame in the page loads, and the preview loads after every change. The trail is the box's own
// texts, in order, and where in them it is. Pure; use-history.ts holds it.

/** Changes less than this apart are one step of undo. */
export const STEP_MS = 1000;
/** Above this many texts, only the newest and the last one of each step are kept. */
const MANY = 600;

export type Trail = {
  /** The element. A box made anew has none of this in it. */
  box: object;
  /** The first slide the box stood for. */
  index: number;
  /** The slides as the box left them. Any others were made elsewhere, and the last step is then not the box's. */
  markdown: string;
  texts: { text: string; step: number }[];
  pos: number;
  /** When the last text was typed; null when the next one starts a step of its own. */
  at: number | null;
  /** The last move was made here and not by the browser, whose own undo and redo do not know of it. */
  ours: boolean;
};

export type Place = Pick<Trail, "box" | "index" | "markdown"> & { text: string };

export type BoxChange = Omit<Place, "text"> & {
  before: string;
  text: string;
  /** The slides before the change. */
  was: string;
  /** Of the input event: it says whether the browser undid, redid, pasted or typed. */
  inputType: string;
  at: number;
  /** Whether the browser can undo and redo further from here. */
  more: { undo: boolean; redo: boolean };
};

/** Whether the last step was made in this box, and the box still says what it left. */
export const isAt = (trail: Trail | null, place: Place): trail is Trail =>
  !!trail && trail.box === place.box && trail.index === place.index && trail.markdown === place.markdown && trail.texts[trail.pos].text === place.text;

const TYPED = /^(insertText|insertLineBreak|insertParagraph|insertCompositionText|deleteContent\w*|deleteWord\w*)$/;

/** The trail after the box changed. An undo or redo of the browser moves along it and is not a change of its own. */
export function follow(trail: Trail | null, c: BoxChange): Trail {
  const { box, index, markdown, text } = c;
  const place = { box, index, markdown, ours: false };
  const from = isAt(trail, { box, index, markdown: c.was, text: c.before }) ? trail : { texts: [{ text: c.before, step: 0 }], pos: 0, at: null };
  if (c.inputType === "historyUndo" || c.inputType === "historyRedo") {
    const undone = c.inputType === "historyUndo";
    const same = from.texts.flatMap((t, i) => (t.text === text && (undone ? i < from.pos : i > from.pos) ? [i] : []));
    // the nearest, unless this was the last the browser had: then it is at the end of what it knew
    const [nearest, farthest] = undone ? [-1, 0] : [0, -1];
    const pos = same.at(c.more[undone ? "undo" : "redo"] ? nearest : farthest);
    return pos === undefined ? { ...place, texts: [{ text, step: 0 }], pos: 0, at: null } : { ...place, texts: from.texts, pos, at: null };
  }
  if (from.texts[from.pos].text === text) return { ...place, texts: from.texts, pos: from.pos, at: from.at };
  const typed = TYPED.test(c.inputType);
  const step = from.texts[from.pos].step + (typed && from.at !== null && c.at - from.at <= STEP_MS ? 0 : 1);
  let texts = [...from.texts.slice(0, from.pos + 1), { text, step }];
  if (texts.length > MANY) texts = texts.filter((t, i) => i >= texts.length - MANY / 2 || texts[i + 1].step !== t.step);
  return { ...place, texts, pos: texts.length - 1, at: typed ? c.at : null };
}

/** The text one step back or on from where the box is, or null when the trail has none, or the last step was not made in this box. */
export function stepBox(trail: Trail | null, place: Place, way: "undo" | "redo"): { text: string; trail: Trail } | null {
  if (!isAt(trail, place)) return null;
  const { texts } = trail;
  let pos = trail.pos;
  if (way === "undo") {
    while (pos >= 0 && texts[pos].step === texts[trail.pos].step) pos--;
  } else {
    if (++pos === texts.length) return null;
    while (texts[pos + 1]?.step === texts[pos].step) pos++;
  }
  return pos < 0 ? null : { text: texts[pos].text, trail: { ...trail, pos, at: null, ours: true } };
}
