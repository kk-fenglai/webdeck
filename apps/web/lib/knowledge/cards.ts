// What a reviewed product card says, field by field, and how it is written into a prompt. Pure, no DB.
import type { CardField, CardSpecs } from "../db/schema";

/** The part of a product card an AI turn reads. */
export type KnowledgeCard = {
  id: string; model: string; name: string; category: string | null; description: string | null; specs: CardSpecs;
  priceRange: CardField | null; moq: CardField | null; certs: CardField<string[]> | null; leadTime: CardField | null; packing: CardField | null;
};

/** One citable field of a card; `fileId`, `file` and `page` say where its text was read, absent when a person typed it. */
export type CardFact = { field: string; text: string; fileId?: string; file?: string; page?: number };

export const SPEC_FIELD = "spec:";
/** The fields a value may cite besides specs, with the names the interface shows for them. */
export const FIELD_LABELS: Record<string, string> = {
  name: "名称", description: "描述", priceRange: "价格", moq: "起订量", certs: "认证", leadTime: "交期", packing: "包装",
};

export const cardLabel = (c: Pick<KnowledgeCard, "model" | "name">) => (c.name === c.model ? c.model : `${c.model} ${c.name}`);

function fact(field: string, f: CardField<string | string[]> | null | undefined): CardFact[] {
  const text = Array.isArray(f?.value) ? f.value.join(", ") : f?.value;
  if (!text) return [];
  // a field edited by hand before edits dropped the source still names the file, but has lost its quote
  const read = f?.source?.fileId && f.source.quote ? f.source : null;
  return [{ field, text, ...(read?.fileName ? { fileId: read.fileId, file: read.fileName } : {}), ...(read?.fileName && read.page ? { page: read.page } : {}) }];
}

export function cardFacts(c: KnowledgeCard): CardFact[] {
  return [
    ...fact("name", { value: c.name }),
    ...fact("description", c.description ? { value: c.description } : null),
    ...(["priceRange", "moq", "certs", "leadTime", "packing"] as const).flatMap((k) => fact(k, c[k])),
    ...Object.entries(c.specs).flatMap(([k, f]) => fact(SPEC_FIELD + k, f)),
  ];
}

/** One card as a line of JSON, so nothing in its text can be taken for the prompt around it. */
export function cardLine(c: KnowledgeCard): string {
  const facts = Object.fromEntries(cardFacts(c).map((f) => [f.field, f.text]));
  return JSON.stringify({ id: c.id, model: c.model, ...(c.category ? { category: c.category } : {}), facts });
}

/** The cards chosen for one turn; `omitted` relevant ones did not fit. */
export type CardSelection = { cards: KnowledgeCard[]; omitted: number };
export const NO_CARDS: CardSelection = { cards: [], omitted: 0 };

export function cardsText({ cards, omitted }: CardSelection): string {
  return [...cards.map(cardLine), ...(omitted ? [`(${omitted} more reviewed cards were not sent)`] : [])].join("\n");
}
