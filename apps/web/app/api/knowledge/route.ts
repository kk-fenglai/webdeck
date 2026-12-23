import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { knowledgeFiles } from "@/lib/db/schema";
import { progressMark, stagesOf } from "@/lib/knowledge/progress";
import { currentMembership, currentUser } from "@/lib/tenant";

export const dynamic = "force-dynamic";

/** How far the files of the knowledge base are, as a mark that changes when one moves on: ?space= → { mark }. Only for the space the page would show. */
export async function GET(req: NextRequest) {
  if (!(await currentUser())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const m = await currentMembership();
  if (!m || m.org.id !== req.nextUrl.searchParams.get("space")) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const files = await db.select({ id: knowledgeFiles.id, status: knowledgeFiles.status, cardsExtracted: knowledgeFiles.cardsExtracted, createdAt: knowledgeFiles.createdAt, updatedAt: knowledgeFiles.updatedAt })
    .from(knowledgeFiles).where(and(eq(knowledgeFiles.orgId, m.org.id), eq(knowledgeFiles.purpose, "knowledge")));
  return NextResponse.json({ mark: progressMark(stagesOf(files)) }, { headers: { "cache-control": "no-store" } });
}
