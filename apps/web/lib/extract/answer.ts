// What the reading process (reader.ts) answers with, and how the site takes it (apart.ts). The answer comes in frames, so
// that neither side holds a second copy of a long text: four bytes of length, one byte that tells JSON from the bytes
// of a picture, and the body. The first one says that the program is ready, before it has seen the file. Every part is
// checked before the site uses it.
import type { FileKind, PageText } from "@/lib/db/schema";
import { msg, type Message } from "@/lib/i18n/errors";
import { MAX_CELLS } from "./read-limits";
import type { SheetCell, SheetCells } from "./sheets";
import { imageMime, OverLimit } from "./sniff";
import { MAX_IMAGE_BYTES, MAX_IMAGES_PER_FILE, MIN_IMAGE_BYTES, type Content, type DocImage } from "./text";

const HEAD = 5;
const JSON_BODY = 0, PICTURE = 1;
const CELLS_IN_ONE = 1000;

/** Reasons a file cannot be read that need nothing beside their code. The process sends the code, and the site has the words. */
const REASONS = ["file.password", "file.archive", "file.pages", "file.key", "file.numbers", "file.damaged", "file.word95", "file.unopened", "file.drm"] as const;
export type Outcome =
  | { content: Content }
  | { refused: Message }
  /** The site names the format from the file's name. */
  | { unsupported: true }
  | { over: "opened" | "parts" };

const KINDS: FileKind[] = ["docx", "pptx", "xlsx", "csv", "text"];

function* frame(type: number, body: Uint8Array) {
  const head = Buffer.allocUnsafe(HEAD);
  head.writeUInt32LE(body.byteLength, 0);
  head.writeUInt8(type, 4);
  yield head;
  yield body;
}
const json = (value: unknown) => frame(JSON_BODY, Buffer.from(JSON.stringify(value)));

export const readyFrame = () => json({ ready: true });

export function* framesOf(o: Outcome): Generator<Uint8Array> {
  if (!("content" in o)) return yield* json("refused" in o ? { refused: o.refused.code } : o);
  const { kind, pages, images, sheets } = o.content;
  yield* json({ kind, sheets: sheets !== null });
  for (const page of pages) yield* json({ page });
  for (const { cells, ...sheet } of sheets ?? []) {
    yield* json({ sheet });
    const all = Object.entries(cells);
    for (let i = 0; i < all.length; i += CELLS_IN_ONE) yield* json({ cells: all.slice(i, i + CELLS_IN_ONE) });
  }
  for (const image of images) yield* frame(PICTURE, image.data);
  yield* json({ done: true });
}

type Shape = Record<string, unknown>;
const isObject = (v: unknown): v is Shape => typeof v === "object" && v !== null && !Array.isArray(v);
const only = (v: Shape, names: string[]) => Object.keys(v).every((k) => names.includes(k));
function must(ok: boolean): asserts ok {
  if (!ok) throw new Error("the reading process gave an answer that does not fit");
}

const VALUE: Record<SheetCell["t"], (v: unknown) => boolean> = {
  n: Number.isFinite, s: (v) => typeof v === "string", d: (v) => typeof v === "string", b: (v) => typeof v === "boolean",
};
function isCell(v: unknown): v is SheetCell {
  return isObject(v) && only(v, ["v", "w", "t"]) && Object.hasOwn(VALUE, String(v.t)) && VALUE[v.t as SheetCell["t"]](v.v) && (v.w === undefined || typeof v.w === "string");
}

/** Takes an answer as it arrives. Throws as soon as something in it is not what framesOf writes, and OverLimit when it is too long. */
export class Answer {
  /** Whether the first frame has come. */
  ready = false;
  /** Null until the last frame has come. */
  outcome: Outcome | null = null;
  private chunks: Buffer[] = [];
  private held = 0;
  private total = 0;
  private cellCount = 0;
  private content: Content | null = null;

  constructor(private readonly maxBytes: number) {}

  push(chunk: Buffer) {
    this.total += chunk.length;
    if (this.total > this.maxBytes) throw new OverLimit("opened");
    this.chunks.push(chunk);
    this.held += chunk.length;
    while (this.held >= HEAD) {
      const size = this.peek().readUInt32LE(0);
      if (this.held < HEAD + size) return;
      const whole = this.joined();
      this.take(whole[4], whole.subarray(HEAD, HEAD + size));
      const rest = whole.subarray(HEAD + size);
      this.chunks = rest.length ? [rest] : [];
      this.held = rest.length;
    }
  }

  private peek() { return this.chunks[0].length >= HEAD ? this.chunks[0] : this.joined(); }
  private joined() {
    if (this.chunks.length > 1) this.chunks = [Buffer.concat(this.chunks)];
    return this.chunks[0];
  }

  private take(type: number, body: Buffer) {
    must(this.outcome === null);
    if (type === PICTURE) return this.picture(body);
    must(type === JSON_BODY);
    const said: unknown = JSON.parse(body.toString("utf8"));
    must(isObject(said));
    if (!this.ready) { must(said.ready === true); this.ready = true; return; }
    if (!this.content) return this.first(said);
    const { pages, sheets } = this.content;
    if (said.done === true) { this.outcome = { content: this.content }; return; }
    if (said.page !== undefined) {
      const p = said.page;
      must(isObject(p) && only(p, ["page", "text", "label"]) && Number.isSafeInteger(p.page) && Number(p.page) >= 0 && typeof p.text === "string" && (p.label === undefined || typeof p.label === "string"));
      pages.push(p as PageText);
      return;
    }
    must(sheets !== null);
    if (said.sheet !== undefined) {
      const s = said.sheet;
      must(isObject(s) && only(s, ["name", "range", "truncated"]) && typeof s.name === "string" && typeof s.range === "string" && typeof s.truncated === "boolean");
      sheets.push({ ...(s as Omit<SheetCells, "cells">), cells: {} });
      return;
    }
    const into = sheets.at(-1)?.cells;
    must(into !== undefined && Array.isArray(said.cells));
    for (const entry of said.cells) {
      must(Array.isArray(entry) && typeof entry[0] === "string" && /^[A-Z]{1,3}[1-9]\d{0,6}$/.test(entry[0]) && isCell(entry[1]));
      must(++this.cellCount <= MAX_CELLS);
      into[entry[0]] = entry[1];
    }
  }

  private first(said: Shape) {
    if (said.unsupported === true) { this.outcome = { unsupported: true }; return; }
    if (said.over === "opened" || said.over === "parts") { this.outcome = { over: said.over }; return; }
    if (said.refused !== undefined) {
      if (said.refused === "file.tooManyCells") { this.outcome = { refused: msg("file.tooManyCells", { max: MAX_CELLS }) }; return; }
      const reason = REASONS.find((r) => r === said.refused);
      must(reason !== undefined);
      this.outcome = { refused: { code: reason } };
      return;
    }
    const kind = KINDS.find((k) => k === said.kind);
    must(kind !== undefined && typeof said.sheets === "boolean");
    this.content = { kind, pages: [], images: [], sheets: said.sheets ? [] : null, unreadPages: [] };
  }

  private picture(body: Buffer) {
    must(this.content !== null);
    const { images } = this.content;
    const data = new Uint8Array(body); // a copy: the frame shares its memory with its neighbours
    const mime = imageMime(data);
    must(mime !== null && images.length < MAX_IMAGES_PER_FILE && data.length >= MIN_IMAGE_BYTES && data.length <= MAX_IMAGE_BYTES);
    const image: DocImage = { id: images.length + 1, mime, data };
    images.push(image);
  }
}
