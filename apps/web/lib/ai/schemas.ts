import { z } from "zod";

// No .int(): zod writes its bounds as minimum and maximum, and Claude refuses a schema that has them.
// Every fact the model emits must say where it came from. No source → it is a placeholder, never a claim.
export const SourceRef = z.object({ page: z.number().describe("1-based page / sheet / slide number in the file"), quote: z.string().describe("short verbatim snippet (≤ 120 chars) supporting the value") });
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
export const ExtractedCards = z.object({ cards: z.array(ExtractedCard), skipped: z.array(z.string()).describe("names of the internal fields left out, never their values"), notes: z.string().nullable().describe("anything ambiguous the user should check") });
export type ExtractedCardT = z.infer<typeof ExtractedCard>;

export const Translation = z.object({ segments: z.array(z.object({ id: z.number(), text: z.string() })) });
