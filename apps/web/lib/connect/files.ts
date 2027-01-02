// How a file gets to Allpage from someone whose AI app they signed in to, which holds no access token. The app asks for a batch
// and is given two sealed notes about it. The `send` one goes in a header of the command that sends a file, and is all that
// command needs. The `page` one is in the address of a page where the person adds files themselves: it opens nothing without
// their own sign-in, and does not pass for the first. Whether the connection still counts is asked on every use.
import { timingSafeEqual } from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { MAX_SOURCES } from "@/lib/connector/limits";
import { keyedHash } from "@/lib/crypto";
import { db, type Db, type Tx } from "@/lib/db";
import { knowledgeFiles } from "@/lib/db/schema";
import type { Membership } from "@/lib/tenant";
import { memberOfConnection } from "./connections";

/** As many files as one page takes. */
export const BATCH_FILES = MAX_SOURCES;
export const BATCH_MINUTES = 30;
export const UPLOAD_HEADER = "x-allpage-upload";

export type Batch = { id: string; connectionId: string; until: number };
type Use = "send" | "page";

const markOf = (use: Use, body: string) => keyedHash(JSON.stringify(["files of an app", use, body]));

export async function seal(use: Use, { id, connectionId, until }: Batch): Promise<string> {
  const body = Buffer.from(JSON.stringify([id, connectionId, until])).toString("base64url");
  return `${body}.${await markOf(use, body)}`;
}

/** What a note says, when it was made here for this use. */
async function unseal(use: Use, note: unknown): Promise<Batch | null> {
  if (typeof note !== "string") return null;
  const [body, mark = ""] = note.split("."), given = Buffer.from(mark), right = Buffer.from(await markOf(use, body));
  if (given.length !== right.length || !timingSafeEqual(given, right)) return null;
  const [id, connectionId, until] = JSON.parse(Buffer.from(body, "base64url").toString()) as [string, string, number];
  return { id, connectionId, until };
}

export const newBatch = (connectionId: string): Batch => ({ id: crypto.randomUUID(), connectionId, until: Date.now() + BATCH_MINUTES * 60_000 });
export const filesPath = (note: string): `/${string}` => `/connect/files?${new URLSearchParams({ u: note })}`;

export type Opened = { m: Membership & { batch: Batch }; app: string };
/** Whose batch a note is about. `expired` also stands for a note that is none; `ended`: the connection does not count any more. */
export async function openBatch(use: Use, note: unknown): Promise<Opened | "expired" | "ended"> {
  const batch = await unseal(use, note);
  if (!batch || batch.until <= Date.now()) return "expired";
  const found = await memberOfConnection(batch.connectionId);
  return found ? { m: { ...found.m, batch }, app: found.app } : "ended";
}

/** Who a command that sends a file speaks for: the note in its header is all it has. */
export async function senderOf(headers: Headers): Promise<Opened["m"] | null> {
  const opened = await openBatch("send", headers.get(UPLOAD_HEADER));
  return typeof opened === "string" ? null : opened.m;
}

/** The ids the files of a batch have. There are no others, so a batch never holds more, however many arrive at once. */
const places = (batchId: string) => Array.from({ length: BATCH_FILES }, (_, i) => `${batchId}-${i + 1}`);

/** The files of a batch that this member sent, in the order they came. */
export const filesOf = (m: Membership, batchId: string) =>
  db.select({ id: knowledgeFiles.id, name: knowledgeFiles.name, kind: knowledgeFiles.kind, size: knowledgeFiles.size, pages: knowledgeFiles.pageCount, sheets: knowledgeFiles.sheets, key: knowledgeFiles.storageKey })
    .from(knowledgeFiles).where(and(inArray(knowledgeFiles.id, places(batchId)), eq(knowledgeFiles.orgId, m.org.id), eq(knowledgeFiles.uploadedBy, m.user.id)))
    .orderBy(asc(knowledgeFiles.createdAt), asc(knowledgeFiles.id));

export async function freePlaces(batchId: string, on: Db | Tx = db): Promise<string[]> {
  const taken = await on.select({ id: knowledgeFiles.id }).from(knowledgeFiles).where(inArray(knowledgeFiles.id, places(batchId)));
  return places(batchId).filter((id) => !taken.some((t) => t.id === id));
}

/** Saves a file in the first free place of its batch. Undefined when there is none. */
export async function saveInBatch(batchId: string, file: typeof knowledgeFiles.$inferInsert, on: Db | Tx = db): Promise<typeof knowledgeFiles.$inferSelect | undefined> {
  for (const id of await freePlaces(batchId, on)) {
    const [row] = await on.insert(knowledgeFiles).values({ ...file, id }).onConflictDoNothing({ target: knowledgeFiles.id }).returning();
    if (row) return row; // else another file took this place meanwhile
  }
}
