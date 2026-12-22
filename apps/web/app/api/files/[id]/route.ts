import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { knowledgeFiles } from "@/lib/db/schema";
import { requireMembership } from "@/lib/tenant";
import { getObject } from "@/lib/storage";
import { canDownloadReportFile } from "@/lib/slides/permissions";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const m = await requireMembership();
  const { id } = await ctx.params;
  const [f] = await db.select().from(knowledgeFiles).where(and(eq(knowledgeFiles.id, id), eq(knowledgeFiles.orgId, m.org.id))).limit(1);
  if (!f) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (f.purpose === "report" && !(await canDownloadReportFile(m.user.id, m.org.id, f.id))) return NextResponse.json({ error: "not found" }, { status: 404 }); // kind-audit:ok
  if (f.kind === "url" && f.sourceUrl) return NextResponse.redirect(f.sourceUrl);
  if (!f.storageKey) return NextResponse.json({ error: "no file" }, { status: 404 });
  const obj = await getObject(f.storageKey);
  if (!obj) return NextResponse.json({ error: "gone" }, { status: 410 });
  return new NextResponse(new Uint8Array(obj.data), { headers: { "content-type": obj.mime ?? f.mime ?? "application/octet-stream", "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`, "cache-control": "private, max-age=3600" } });
}
