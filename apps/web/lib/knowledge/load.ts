// Reads the product cards an AI turn may use.
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { knowledgeFiles, productCards } from "@/lib/db/schema";
import type { DbExecutor } from "@/lib/publish";
import type { KnowledgeCard } from "./cards";
import type { CardFiles } from "./source-place";

/** The company's reviewed cards, latest change first; with `ids`, only those among them. */
export function approvedCards(orgId: string, ids?: string[], exec: DbExecutor = db) {
  const c = productCards;
  return exec.select({
    id: c.id, model: c.model, name: c.name, category: c.category, description: c.description, specs: c.specs,
    priceRange: c.priceRange, moq: c.moq, certs: c.certs, leadTime: c.leadTime, packing: c.packing,
  }).from(c).where(and(eq(c.orgId, orgId), eq(c.approved, true), ids && inArray(c.id, ids))).orderBy(desc(c.updatedAt));
}

export const loadApprovedCards = async (orgId: string): Promise<KnowledgeCard[]> => approvedCards(orgId);

/** The company's spreadsheets among the files that hold these cards, for the names of their sheets. */
export async function cardSheetFiles(orgId: string, fileIds: string[]): Promise<CardFiles> {
  if (!fileIds.length) return new Map();
  const f = knowledgeFiles;
  const rows = await db.select({ id: f.id, kind: f.kind, pages: f.pages }).from(f).where(and(eq(f.orgId, orgId), eq(f.kind, "xlsx"), inArray(f.id, fileIds)));
  return new Map(rows.map(({ id, ...file }) => [id, file]));
}
