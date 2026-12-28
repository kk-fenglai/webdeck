import { NextResponse } from "next/server";
import { fileOf } from "@/lib/spaces";
import { requireMembership } from "@/lib/tenant";
import { fileResponse } from "@/lib/file-response";
import { logFailure } from "@/lib/errors";
import { getObject } from "@/lib/storage";
import { canDownloadReportFile } from "@/lib/slides/permissions";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { user } = await requireMembership();
  const { id } = await ctx.params;
  const f = await fileOf(user, id);
  if (!f) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (f.purpose === "report" && !(await canDownloadReportFile(user.id, f.orgId, f.id))) return NextResponse.json({ error: "not found" }, { status: 404 }); // kind-audit:ok
  if (f.kind === "url" && f.sourceUrl) return NextResponse.redirect(f.sourceUrl);
  if (!f.storageKey) return NextResponse.json({ error: "no file" }, { status: 404 });
  let obj: Awaited<ReturnType<typeof getObject>>;
  try {
    obj = await getObject(f.storageKey);
  } catch (e) {
    logFailure("failed", e, { stage: "read upload", file: id });
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
  if (!obj) return NextResponse.json({ error: "gone" }, { status: 410 });
  return fileResponse(obj.data, f.name);
}
