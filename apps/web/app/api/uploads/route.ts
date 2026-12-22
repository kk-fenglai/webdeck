import { NextRequest, NextResponse } from "next/server";
import { currentUser, memberOfSpace } from "@/lib/tenant";
import { putObject } from "@/lib/storage";
import { refuseUpload, verifyPut } from "@/lib/upload-ticket";
import { startUpload } from "@/lib/uploads";
import type { Refused } from "@/lib/i18n/errors";

export const dynamic = "force-dynamic";

/** Asks where to send a file: { name, size, type, space } → { key, url, method, headers }. Then PUT the file there and hand `key` to where it is used, in the same space. */
export async function POST(req: NextRequest) {
  if (!(await currentUser())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const r = await req.json().catch(() => ({}));
  const m = await memberOfSpace(r.space);
  if (!m) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const refused = refuseUpload(r);
  if (refused) return NextResponse.json({ error: refused } satisfies Refused, { status: r.size > 0 ? 413 : 400 });
  return NextResponse.json(await startUpload(m.org.id, r));
}

/** Receives the file itself when no object storage is configured (development, self-hosted): the signed token says where it goes. */
export async function PUT(req: NextRequest) {
  const claim = await verifyPut(req.nextUrl.searchParams.get("t") ?? "", process.env.AUTH_SECRET ?? "");
  if (!claim) return NextResponse.json({ error: "This upload link is not valid or has expired." }, { status: 403 });
  const data = new Uint8Array(await req.arrayBuffer());
  if (data.byteLength !== claim.size) return NextResponse.json({ error: "The file is not the size that was announced." }, { status: 400 });
  await putObject(claim.key, data, claim.type);
  return new NextResponse(null, { status: 200 });
}
