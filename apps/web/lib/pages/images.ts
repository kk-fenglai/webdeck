import { failureLog } from "@/lib/errors";
import { checkImage } from "./image-bytes";
import { fillSlots, findSlots, type Aspect, type Slot } from "./slots";
import { msg, type Message } from "@/lib/i18n/errors";

export const MAX_IMAGES_PER_TURN = 6;
/** The model logRun records for calls made in mock mode; such images are not counted. */
const MOCK_MODEL = "mock";

type Bytes = { data: Uint8Array; mime: string };
export type NewPageImage = { id: string; orgId: string; deckId: string; key: string; mime: string; source: "upload" | "ai"; prompt: string | null; createdBy: string };

/** Everything resolveImages touches outside itself, injected so tests run without a model, storage or database. */
export type ImageIo = {
  generate: (prompt: string, aspect: Aspect, signal: AbortSignal) => Promise<Bytes>;
  /** The bytes of an uploaded file of this organization; null when there is no such file. */
  readFile: (orgId: string, fileId: string) => Promise<Bytes | null>;
  put: (key: string, data: Uint8Array, mime: string) => Promise<void>;
  insertImage: (row: NewPageImage) => Promise<void>;
};

type Ctx = { deck: { id: string; orgId: string }; userId: string };

// Imported lazily: lib/db throws on import without DATABASE_URL, and the tests pass their own io.
function realIo({ deck, userId }: Ctx): ImageIo {
  return {
    async generate(prompt, aspect, signal) {
      const [{ generateImage }, { AiFailure, describeAiError, logRun, IMAGE_MODEL, MOCK }] = await Promise.all([import("@/lib/ai/image"), import("@/lib/ai/client")]);
      const t0 = Date.now();
      const log = (status: "ok" | "failed", error?: Message) =>
        logRun({ orgId: deck.orgId, deckId: deck.id, userId, kind: "image", input: { prompt, aspect }, model: MOCK ? MOCK_MODEL : IMAGE_MODEL, durationMs: Date.now() - t0, status, error });
      try {
        const img = await generateImage(prompt, aspect, signal);
        await log("ok");
        return img;
      } catch (e) {
        const stopped = msg(signal.reason?.name === "TimeoutError" ? "timeout" : "aborted");
        const failure = new AiFailure(signal.aborted ? stopped : describeAiError(e, { stage: "image", model: IMAGE_MODEL, deck: deck.id, afterMs: Date.now() - t0 }));
        await log("failed", failure.said);
        throw failure;
      }
    },
    async readFile(orgId, fileId) {
      const [{ db }, { knowledgeFiles }, { getObject }, { and, eq }] = await Promise.all([import("@/lib/db"), import("@/lib/db/schema"), import("@/lib/storage"), import("drizzle-orm")]);
      const [f] = await db.select().from(knowledgeFiles).where(and(eq(knowledgeFiles.id, fileId), eq(knowledgeFiles.orgId, orgId))).limit(1);
      if (!f?.storageKey) return null;
      const obj = await getObject(f.storageKey);
      return obj ? { data: obj.data, mime: f.mime ?? obj.mime ?? "" } : null;
    },
    async put(key, data, mime) {
      await (await import("@/lib/storage")).putObject(key, data, mime);
    },
    async insertImage(row) {
      const [{ db }, { pageImages }] = await Promise.all([import("@/lib/db"), import("@/lib/db/schema")]);
      await db.insert(pageImages).values(row);
    },
  };
}

/**
 * Turns the page's image placeholders into stored images: an uploaded file is copied, a description is drawn by the image
 * model (at most MAX_IMAGES_PER_TURN per call, in parallel). A slot whose image fails stays a placeholder for a later turn.
 * The html is model output, so a file slot is used only when its id is in `files`, the files linked to this page.
 * With `generate: false` (no time left in the turn) nothing is drawn and every description counts as left over.
 */
export async function resolveImages(o: Ctx & { html: string; files: ReadonlySet<string>; generate: boolean; signal: AbortSignal; onProgress?: (done: number, total: number) => void }, io: ImageIo = realIo(o)): Promise<{ html: string; generated: number; uploaded: number; leftover: number; failed: number }> {
  const slots = findSlots(o.html);
  const gens = slots.filter((s) => s.kind === "gen");
  const files = slots.filter((s) => s.kind === "file");
  const batch = o.generate ? gens.slice(0, MAX_IMAGES_PER_TURN) : [];

  // Every image passes checkImage here, whichever io produced it.
  async function store(bytes: Bytes, source: NewPageImage["source"], prompt: string | null) {
    const { data, mime } = checkImage(bytes);
    const id = crypto.randomUUID();
    const key = `${o.deck.orgId}/page-images/${id}`;
    await io.put(key, data, mime);
    await io.insertImage({ id, orgId: o.deck.orgId, deckId: o.deck.id, key, mime, source, prompt, createdBy: o.userId });
    return id;
  }

  // One copy per file, however many slots show it.
  const copies = new Map<string, Promise<string | null>>();
  const copy = (fileId: string) => {
    if (!o.files.has(fileId)) return Promise.resolve(null);
    if (!copies.has(fileId)) copies.set(fileId, io.readFile(o.deck.orgId, fileId).then((b) => (b ? store(b, "upload", null) : null)));
    return copies.get(fileId)!;
  };

  let drawn = 0;
  const settle = async (s: Slot): Promise<[Slot, string | null]> => {
    try {
      return [s, s.kind === "gen" ? await store(await io.generate(s.prompt, s.aspect, o.signal), "ai", s.prompt) : await copy(s.fileId)];
    } catch (e) {
      console.error("[webdeck] page image", failureLog(e, { deck: o.deck.id, image: s.kind }));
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
    leftover: gens.length - batch.length,
    failed: results.filter(([, id]) => id === null).length,
  };
}

export function monthStartUtc(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/**
 * Images drawn by the image model since the first day of this month (UTC), for the organization or for one user of it.
 * Counts the run log, so deleting a page does not lower it; mock-mode placeholders are not counted.
 */
export async function imagesThisMonth(orgId: string, userId?: string): Promise<number> {
  const [{ db }, { generations }, { and, eq, gte, count, isNull, ne, or }] = await Promise.all([import("@/lib/db"), import("@/lib/db/schema"), import("drizzle-orm")]);
  const [row] = await db.select({ n: count() }).from(generations)
    .where(and(eq(generations.orgId, orgId), eq(generations.kind, "image"), eq(generations.status, "ok"), or(isNull(generations.model), ne(generations.model, MOCK_MODEL)), gte(generations.createdAt, monthStartUtc(new Date())), userId ? eq(generations.userId, userId) : undefined));
  return row?.n ?? 0;
}
