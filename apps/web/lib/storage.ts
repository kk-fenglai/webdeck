// Object storage: S3-compatible (R2 / Neon Object Storage / OSS) when configured, else the `blobs` table (dev).
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { blobs } from "@/lib/db/schema";

const s3cfg = process.env.S3_BUCKET && process.env.S3_ENDPOINT && process.env.S3_ACCESS_KEY_ID && process.env.S3_SECRET_ACCESS_KEY
  ? { bucket: process.env.S3_BUCKET, endpoint: process.env.S3_ENDPOINT, region: process.env.S3_REGION ?? "auto", accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY }
  : null;

export const storageMode = s3cfg ? "s3" : "db";

async function s3() {
  const { S3Client } = await import("@aws-sdk/client-s3");
  return new S3Client({ region: s3cfg!.region, endpoint: s3cfg!.endpoint, forcePathStyle: true, credentials: { accessKeyId: s3cfg!.accessKeyId, secretAccessKey: s3cfg!.secretAccessKey } });
}

export async function putObject(key: string, data: Uint8Array, mime?: string) {
  if (s3cfg) {
    const { PutObjectCommand } = await import("@aws-sdk/client-s3");
    await (await s3()).send(new PutObjectCommand({ Bucket: s3cfg.bucket, Key: key, Body: data, ContentType: mime }));
    return;
  }
  const b64 = Buffer.from(data).toString("base64");
  await db.insert(blobs).values({ key, mime, data: b64, size: data.byteLength }).onConflictDoUpdate({ target: blobs.key, set: { data: b64, mime, size: data.byteLength } });
}

export async function getObject(key: string): Promise<{ data: Uint8Array; mime?: string } | null> {
  if (s3cfg) {
    const { GetObjectCommand } = await import("@aws-sdk/client-s3");
    try {
      const r = await (await s3()).send(new GetObjectCommand({ Bucket: s3cfg.bucket, Key: key }));
      const bytes = await r.Body!.transformToByteArray();
      return { data: bytes, mime: r.ContentType };
    } catch { return null; }
  }
  const [row] = await db.select().from(blobs).where(eq(blobs.key, key)).limit(1);
  return row ? { data: new Uint8Array(Buffer.from(row.data, "base64")), mime: row.mime ?? undefined } : null;
}

export async function deleteObject(key: string) {
  if (s3cfg) {
    const { DeleteObjectCommand } = await import("@aws-sdk/client-s3");
    await (await s3()).send(new DeleteObjectCommand({ Bucket: s3cfg.bucket, Key: key })).catch(() => {});
    return;
  }
  await db.delete(blobs).where(eq(blobs.key, key));
}
