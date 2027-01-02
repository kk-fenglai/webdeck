import { appUrl } from "@/lib/urls";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { knowledgeFiles } from "@/lib/db/schema";
import { logFailure } from "@/lib/errors";
import { deleteObject, getObject, presignPut, storageMode } from "@/lib/storage";
import { MAX_FILE_BYTES } from "@/lib/extract/text";
import { nameOfKey, newKey, ownsKey, signPut, UPLOAD_TTL_MS, type UploadRequest } from "@/lib/upload-ticket";

export type UploadTicket = { key: string; url: string; method: "PUT"; headers: Record<string, string> };

/** Where to send a file: object storage directly when it is configured, else Allpage's own upload route. */
export async function startUpload(orgId: string, r: UploadRequest): Promise<UploadTicket> {
  const key = newKey(orgId, r.name);
  const type = r.type || "application/octet-stream";
  const headers = { "content-type": type };
  if (storageMode === "s3") return { key, url: await presignPut(key, type, r.size), method: "PUT", headers };
  const token = await signPut({ key, type, size: r.size, exp: Date.now() + UPLOAD_TTL_MS }, process.env.AUTH_SECRET ?? "");
  return { key, url: appUrl(`/api/uploads?t=${encodeURIComponent(token)}`), method: "PUT", headers };
}

/** The file an upload left at `key`; null when the key is not this organization's or no file arrived. Throws when the store does not say. */
export async function takeUpload(orgId: string, key: unknown): Promise<{ data: Uint8Array; name: string; mime: string | null } | null> {
  if (typeof key !== "string" || !ownsKey(orgId, key)) return null;
  const got = await getObject(key);
  if (!got || got.data.byteLength === 0 || got.data.byteLength > MAX_FILE_BYTES) return null;
  const mime = got.mime && got.mime !== "application/octet-stream" ? got.mime : null;
  return { data: got.data, name: nameOfKey(key), mime };
}

/** Deletes what an upload left at `key` when its file was not begun, unless an earlier request with the same key kept it. Best effort: the person sends the file again either way. */
export async function dropUpload(key: string): Promise<void> {
  try {
    const [kept] = await db.select({ id: knowledgeFiles.id }).from(knowledgeFiles).where(eq(knowledgeFiles.storageKey, key)).limit(1);
    if (!kept) await deleteObject(key);
  } catch (e) {
    // the end of an upload's key is its file name
    logFailure("delete stored file", e, { key: key.split("/").slice(0, 2).join("/") });
  }
}
