import { z } from "zod";

// Every fact the model emits must say where it came from. No source → it is a placeholder, never a claim.
export const SourceRef = z.object({ page: z.number().int().describe("1-based page / sheet / slide number in the file"), quote: z.string().describe("short verbatim snippet (≤ 120 chars) supporting the value") });
export const Field = z.object({ value: z.string(), source: SourceRef });

export const ExtractedCard = z.object({
  model: z.string().describe("model number / SKU exactly as written"),
  name: z.string().describe("short product name in the catalogue's language"),
  category: z.string().nullable(),
  description: z.string().nullable().describe("one sentence; only facts present in the file"),
  specs: z.array(z.object({ key: z.string(), value: z.string(), source: SourceRef })).describe("technical parameters: dimension, material, power, capacity, colour…"),
  priceRange: Field.nullable().describe("as written, including currency and incoterm if stated"),
  moq: Field.nullable(),
  certs: z.object({ value: z.array(z.string()), source: SourceRef }).nullable(),
  leadTime: Field.nullable(),
  packing: Field.nullable(),
});
export const ExtractedCards = z.object({ cards: z.array(ExtractedCard), notes: z.string().nullable().describe("anything ambiguous the user should check") });
export type ExtractedCardT = z.infer<typeof ExtractedCard>;

// Proposal: fixed skeleton (PRD 5.2). Text fields may contain [[TODO: …]] placeholders when the knowledge base has no fact.
const T = z.string();
export const Proposal = z.object({
  title: T,
  cover: z.object({ headline: T, subline: T }),
  company: z.object({ headline: T, stats: z.array(z.object({ value: T, label: T })).max(4), bullets: z.array(T).max(5) }),
  why: z.object({ headline: T, columns: z.array(z.object({ title: T, bullets: z.array(T).max(4) })).min(2).max(3) }),
  products: z.object({ headline: T, intro: T.nullable(), items: z.array(z.object({ cardId: T.nullable(), model: T, name: T, highlight: T, specs: z.array(z.object({ key: T, value: T, sourceLabel: T.nullable() })).max(6) })).max(6) }),
  pricing: z.object({ headline: T, terms: T, rows: z.array(z.object({ model: T, spec: T, moq: T, unitPrice: T, leadTime: T, sourceLabel: T.nullable() })).max(10), notes: z.array(T).max(5) }),
  certs: z.object({ headline: T, certifications: z.array(T), references: z.array(T) }),
  timeline: z.object({ headline: T, steps: z.array(z.object({ when: T, what: T })).min(3).max(7) }),
  contact: z.object({ headline: T, subline: T }),
  missing: z.array(T).describe("facts you needed but could not find in the knowledge base"),
});
export type ProposalT = z.infer<typeof Proposal>;

export const Revision = z.object({ markdown: z.string().describe("the full replacement Markdown for this one slide, same conventions, no slide separators") });
export const Shortlist = z.object({ picks: z.array(z.object({ slug: z.string(), reason: z.string() })).length(3) });
export const Translation = z.object({ segments: z.array(z.object({ id: z.number().int(), text: z.string() })) });
