// Object storage: S3-compatible (R2 / Neon Object Storage / OSS) when configured, else the `blobs` table (dev).
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { blobs } from "@/lib/db/schema";
import { filled } from "@/lib/env";

const s3cfg = process.env.S3_BUCKET && process.env.S3_ENDPOINT && process.env.S3_ACCESS_KEY_ID && process.env.S3_SECRET_ACCESS_KEY
  ? { bucket: process.env.S3_BUCKET, endpoint: process.env.S3_ENDPOINT, region: filled(process.env.S3_REGION) ?? "auto", accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY }
  : null;

export const storageMode = s3cfg ? "s3" : "db";

/**
 * How long one file may take on its way to or from the store, tries and all: 50 MB at 4.5 Mbit/s. A function that uses it
 * needs time for the rest of its work too (store-limits.test.ts). The browser's own upload (presignPut) does not come by here.
 */
export const TRANSFER_MS = 90_000;
/** Nothing is transferred, and the person is waiting for a file that is gone from the database already. */
const DELETE_MS = 10_000;

async function s3() {
  const { S3Client } = await import("@aws-sdk/client-s3");
  // WHEN_REQUIRED: by default the SDK signs a CRC32 of the body into presigned PUT URLs, computed before the body exists,
  // so the store refuses the real file with BadDigest.
  // connectionTimeout: only until the store takes the connection, so a slow transfer of a big file is not cut; the SDK tries
  // three times. Not requestTimeout: it counts the upload itself, and the wait before the body of a big one is sent.
  return new S3Client({ requestHandler: { connectionTimeout: 10_000 }, region: s3cfg!.region, endpoint: s3cfg!.endpoint, forcePathStyle: true, requestChecksumCalculation: "WHEN_REQUIRED", credentials: { accessKeyId: s3cfg!.accessKeyId, secretAccessKey: s3cfg!.secretAccessKey } });
}

/**
 * Asks the store one thing within `ms`, or until `stop`, whichever is first; then the connection is broken off and this
 * throws the signal's reason. A write that was broken off may still have arrived. No connection outlives its question: left
 * open, the ones of a few hundred files use up what the server may open.
 */
async function within<T>(ms: number, stop: AbortSignal | undefined, ask: (client: Awaited<ReturnType<typeof s3>>, on: { abortSignal: AbortSignal }) => Promise<T>): Promise<T> {
  const limit = AbortSignal.timeout(ms);
  const abortSignal = stop ? AbortSignal.any([stop, limit]) : limit;
  const client = await s3();
  try {
    return await ask(client, { abortSignal });
  } catch (e) {
    throw abortSignal.aborted ? abortSignal.reason : e;
  } finally {
    client.destroy();
  }
}

/** `stop`: the caller's own deadline, when it has less time than TRANSFER_MS. */
export async function putObject(key: string, data: Uint8Array, mime?: string, stop?: AbortSignal) {
  if (s3cfg) {
    const { PutObjectCommand } = await import("@aws-sdk/client-s3");
    await within(TRANSFER_MS, stop, (client, on) => client.send(new PutObjectCommand({ Bucket: s3cfg.bucket, Key: key, Body: data, ContentType: mime }), on));
    return;
  }
  const b64 = Buffer.from(data).toString("base64");
  await db.insert(blobs).values({ key, mime, data: b64, size: data.byteLength }).onConflictDoUpdate({ target: blobs.key, set: { data: b64, mime, size: data.byteLength } });
}

/** A URL the browser can PUT exactly this object to, for a quarter of an hour. The size is signed, so a bigger file is refused by the store. */
export async function presignPut(key: string, mime: string, size: number) {
  const { PutObjectCommand } = await import("@aws-sdk/client-s3");
  const { getSignedUrl } = await import("@aws-sdk/s3-request-presigner");
  const cmd = new PutObjectCommand({ Bucket: s3cfg!.bucket, Key: key, ContentType: mime, ContentLength: size });
  return getSignedUrl(await s3(), cmd, { expiresIn: 15 * 60, signableHeaders: new Set(["content-type", "content-length"]) });
}

/** Null only when the store says there is no such file. When it does not answer or refuses, this throws: the file may well be there. */
export async function getObject(key: string, stop?: AbortSignal): Promise<{ data: Uint8Array; mime?: string } | null> {
  if (s3cfg) {
    const { GetObjectCommand } = await import("@aws-sdk/client-s3");
    try {
      return await within(TRANSFER_MS, stop, async (client, on) => {
        const r = await client.send(new GetObjectCommand({ Bucket: s3cfg.bucket, Key: key }), on);
        return { data: await r.Body!.transformToByteArray(), mime: r.ContentType };
      });
    } catch (e) {
      const { name, $metadata } = e as { name?: string; $metadata?: { httpStatusCode?: number } };
      if ($metadata?.httpStatusCode === 404 && name !== "NoSuchBucket") return null;
      throw e;
    }
  }
  const [row] = await db.select().from(blobs).where(eq(blobs.key, key)).limit(1);
  return row ? { data: new Uint8Array(Buffer.from(row.data, "base64")), mime: row.mime ?? undefined } : null;
}

export async function deleteObject(key: string, stop?: AbortSignal) {
  if (s3cfg) {
    const { DeleteObjectCommand } = await import("@aws-sdk/client-s3");
    await within(DELETE_MS, stop, (client, on) => client.send(new DeleteObjectCommand({ Bucket: s3cfg.bucket, Key: key }), on));
    return;
  }
  await db.delete(blobs).where(eq(blobs.key, key));
}
