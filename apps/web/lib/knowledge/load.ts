// Reads the product cards an AI turn may use.
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { productCards } from "@/lib/db/schema";
import type { DbExecutor } from "@/lib/publish";
import type { KnowledgeCard } from "./cards";

/** The company's reviewed cards, latest change first; with `ids`, only those among them. */
export function approvedCards(orgId: string, ids?: string[], exec: DbExecutor = db) {
  const c = productCards;
  return exec.select({
    id: c.id, model: c.model, name: c.name, category: c.category, description: c.description, specs: c.specs,
    priceRange: c.priceRange, moq: c.moq, certs: c.certs, leadTime: c.leadTime, packing: c.packing,
  }).from(c).where(and(eq(c.orgId, orgId), eq(c.approved, true), ids && inArray(c.id, ids))).orderBy(desc(c.updatedAt));
}

export const loadApprovedCards = async (orgId: string): Promise<KnowledgeCard[]> => approvedCards(orgId);
