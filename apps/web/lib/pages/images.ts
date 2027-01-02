import { logFailure, UserError } from "@/lib/errors";
import { checkImage } from "./image-bytes";
import { fillSlots, findSlots, type Aspect, type Slot } from "./slots";
import { msg, type Message } from "@/lib/i18n/errors";

export const MAX_IMAGES_PER_TURN = 6;
/** Pictures drawn for one page over all its turns, also those no longer in it. At about $0.04 each, ten cost as much as writing a long page. */
export const MAX_IMAGES_PER_PAGE = 10;
/** The model logRun records for calls made in mock mode; such images are not counted. */
const MOCK_MODEL = "mock";

type Usage = import("@/lib/ai/client").Usage;
type Bytes = { data: Uint8Array; mime: string };
export type NewPageImage = { id: string; orgId: string; deckId: string; key: string; mime: string; source: "upload" | "ai"; prompt: string | null; createdBy: string };

/** Everything resolveImages touches outside itself, injected so tests run without a model, storage or database. */
export type ImageIo = {
  generate: (prompt: string, aspect: Aspect, signal: AbortSignal) => Promise<Bytes & { usage?: Usage | null }>;
  /** The bytes of an uploaded file of this organization; null when there is no such file. */
  readFile: (orgId: string, fileId: string, signal: AbortSignal) => Promise<Bytes | null>;
  put: (key: string, data: Uint8Array, mime: string, signal: AbortSignal) => Promise<void>;
  insertImage: (row: NewPageImage) => Promise<void>;
  /** How many pictures were drawn for this page before. */
  drawn: () => Promise<number>;
};

type Ctx = { deck: { id: string; orgId: string }; userId: string; turnId: string };

// Imported lazily: lib/db throws on import without DATABASE_URL, and the tests pass their own io.
function realIo({ deck, userId, turnId }: Ctx): ImageIo {
  return {
    async generate(prompt, aspect, signal) {
      const [{ generateImage }, { AiFailure, describeAiError, logRun, IMAGE_MODEL, MOCK }] = await Promise.all([import("@/lib/ai/image"), import("@/lib/ai/client")]);
      const t0 = Date.now();
      const log = (status: "ok" | "failed", error?: Message, usage?: Usage | null) =>
        logRun({ orgId: deck.orgId, deckId: deck.id, userId, kind: "image", input: { prompt, aspect, turn: turnId }, model: MOCK ? MOCK_MODEL : IMAGE_MODEL, usage, durationMs: Date.now() - t0, status, error });
      try {
        const img = await generateImage(prompt, aspect, signal);
        await log("ok", undefined, img.usage);
        return img;
      } catch (e) {
        const stopped = msg(signal.reason?.name === "TimeoutError" ? "timeout" : "aborted");
        const failure = new AiFailure(signal.aborted ? stopped : describeAiError(e, { stage: "image", model: IMAGE_MODEL, deck: deck.id, afterMs: Date.now() - t0 }));
        await log("failed", failure.said);
        throw failure;
      }
    },
    async readFile(orgId, fileId, signal) {
      const [{ db }, { knowledgeFiles }, { getObject }, { and, eq }] = await Promise.all([import("@/lib/db"), import("@/lib/db/schema"), import("@/lib/storage"), import("drizzle-orm")]);
      const [f] = await db.select().from(knowledgeFiles).where(and(eq(knowledgeFiles.id, fileId), eq(knowledgeFiles.orgId, orgId))).limit(1);
      if (!f?.storageKey) return null;
      const obj = await getObject(f.storageKey, signal);
      return obj ? { data: obj.data, mime: f.mime ?? obj.mime ?? "" } : null;
    },
    async put(key, data, mime, signal) {
      await (await import("@/lib/storage")).putObject(key, data, mime, signal);
    },
    async insertImage(row) {
      const [{ db }, { pageImages }] = await Promise.all([import("@/lib/db"), import("@/lib/db/schema")]);
      await db.insert(pageImages).values(row);
    },
    drawn: () => countDrawn({ orgId: deck.orgId, deckId: deck.id }),
  };
}

/**
 * Turns the page's image placeholders into stored images: an uploaded file is copied, a description is drawn by the image
 * model (at most MAX_IMAGES_PER_TURN per call, in parallel, and MAX_IMAGES_PER_PAGE over the life of the page). A slot whose image fails stays a placeholder for a later turn.
 * The html is model output, so a file slot is used only when its id is in `files`, the files linked to this page.
 * `used` is what each drawn picture that is now in the page took, null for one that came without saying.
 * With `generate: false` (no time left in the turn) nothing is drawn. `leftover` can be drawn in a later turn, `over` never.
 */
export async function resolveImages(o: Ctx & { html: string; files: ReadonlySet<string>; generate: boolean; signal: AbortSignal; onProgress?: (done: number, total: number) => void; onError?: (reason: Message) => void }, io: ImageIo = realIo(o)): Promise<{ html: string; generated: number; uploaded: number; leftover: number; over: number; failed: number; used: (Usage | null)[] }> {
  const slots = findSlots(o.html);
  const gens = slots.filter((s) => s.kind === "gen");
  const files = slots.filter((s) => s.kind === "file");
  const room = gens.length ? Math.max(0, MAX_IMAGES_PER_PAGE - await io.drawn()) : 0;
  const batch = o.generate ? gens.slice(0, Math.min(room, MAX_IMAGES_PER_TURN)) : [];

  // Every image passes checkImage here, whichever io produced it.
  async function store(bytes: Bytes, source: NewPageImage["source"], prompt: string | null) {
    const { data, mime } = checkImage(bytes);
    const id = crypto.randomUUID();
    const key = `${o.deck.orgId}/page-images/${id}`;
    await io.put(key, data, mime, o.signal);
    await io.insertImage({ id, orgId: o.deck.orgId, deckId: o.deck.id, key, mime, source, prompt, createdBy: o.userId });
    return id;
  }

  // One copy per file, however many slots show it.
  const copies = new Map<string, Promise<string | null>>();
  const copy = (fileId: string) => {
    if (!o.files.has(fileId)) return Promise.resolve(null);
    if (!copies.has(fileId)) copies.set(fileId, io.readFile(o.deck.orgId, fileId, o.signal).then((b) => (b ? store(b, "upload", null) : null)));
    return copies.get(fileId)!;
  };

  let drawn = 0;
  const used: (Usage | null)[] = [];
  const draw = async (s: Slot & { kind: "gen" }) => {
    const { usage, ...bytes } = await io.generate(s.prompt, s.aspect, o.signal);
    const id = await store(bytes, "ai", s.prompt);
    used.push(usage ?? null);
    return id;
  };
  const settle = async (s: Slot): Promise<[Slot, string | null]> => {
    try {
      return [s, s.kind === "gen" ? await draw(s) : await copy(s.fileId)];
    } catch (e) {
      logFailure("page image", e, { deck: o.deck.id, image: s.kind });
      if (e instanceof UserError) o.onError?.(e.said);
      return [s, null];
    } finally {
      if (s.kind === "gen") o.onProgress?.(++drawn, batch.length);
    }
  };
  if (batch.length) o.onProgress?.(0, batch.length);
  const results = await Promise.all([...files, ...batch].map(settle));

  const filled = new Map(results.filter((r): r is [Slot, string] => r[1] !== null).map(([s, imageId]) => [s.index, imageId]));
  const count = (kind: Slot["kind"]) => results.filter(([s, id]) => s.kind === kind && id !== null).length;
  return {
    html: fillSlots(o.html, filled),
    generated: count("gen"),
    uploaded: count("file"),
    leftover: Math.min(gens.length, room) - batch.length,
    over: Math.max(0, gens.length - room),
    failed: results.filter(([, id]) => id === null).length,
    used,
  };
}

export function monthStartUtc(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Pictures the model drew, from the run log: replacing one or deleting a page does not lower the number; mock-mode placeholders are not counted. */
async function countDrawn(of: { orgId: string; deckId?: string; userId?: string; since?: Date }): Promise<number> {
  const [{ db }, { generations: g }, { and, eq, gte, count, isNull, ne, or }] = await Promise.all([import("@/lib/db"), import("@/lib/db/schema"), import("drizzle-orm")]);
  const [row] = await db.select({ n: count() }).from(g).where(and(
    eq(g.kind, "image"), eq(g.status, "ok"), or(isNull(g.model), ne(g.model, MOCK_MODEL)),
    eq(g.orgId, of.orgId), of.deckId ? eq(g.deckId, of.deckId) : undefined,
    of.userId ? eq(g.userId, of.userId) : undefined, of.since ? gte(g.createdAt, of.since) : undefined));
  return row?.n ?? 0;
}

/** Images drawn by the image model since the first day of this month (UTC), for the organization or for one user of it. */
export const imagesThisMonth = (orgId: string, userId?: string) => countDrawn({ orgId, userId, since: monthStartUtc(new Date()) });
