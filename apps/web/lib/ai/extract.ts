// Knowledge file → product cards. Spreadsheets are parsed deterministically; prose (PDF / PPTX / DOCX / URL) goes through the model
// with a schema that forces a page + quote for every value.
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { knowledgeFiles, productCards, type CardSource, type CardSpecs, type PageText } from "@/lib/db/schema";
import { structured, MOCK, logRun, describeAiError } from "./client";
import { ExtractedCards, type ExtractedCardT } from "./schemas";

type KFile = typeof knowledgeFiles.$inferSelect;

export async function extractCardsForFile(fileId: string) {
  const [file] = await db.select().from(knowledgeFiles).where(eq(knowledgeFiles.id, fileId)).limit(1);
  if (!file || file.purpose !== "knowledge") return; // report files never feed product cards
  await db.update(knowledgeFiles).set({ status: "extracting", error: null, updatedAt: new Date() }).where(eq(knowledgeFiles.id, fileId));
  const started = Date.now();
  try {
    let cards: ExtractedCardT[] = [];
    let usage: { input_tokens: number; output_tokens: number } | null = null;
    if (file.kind === "xlsx" || file.kind === "csv") cards = cardsFromTables(file.pages);
    else if (file.kind === "image") cards = [];
    else if (MOCK) cards = mockCards(file.pages);
    else {
      const r = await extractWithModel(file);
      cards = r.cards; usage = r.usage;
    }
    // replace previous cards from this file
    await db.delete(productCards).where(eq(productCards.fileId, fileId));
    if (cards.length) {
      await db.insert(productCards).values(cards.map((c) => toRow(c, file)));
    }
    await db.update(knowledgeFiles).set({ status: "ready", cardsExtracted: cards.length, updatedAt: new Date() }).where(eq(knowledgeFiles.id, fileId));
    await logRun({ orgId: file.orgId, userId: file.uploadedBy, kind: "extract", input: { fileId, kind: file.kind, pages: file.pageCount }, usage, durationMs: Date.now() - started, status: "ok" });
  } catch (e) {
    const msg = describeAiError(e);
    await db.update(knowledgeFiles).set({ status: "failed", error: msg.slice(0, 500), updatedAt: new Date() }).where(eq(knowledgeFiles.id, fileId));
    await logRun({ orgId: file.orgId, userId: file.uploadedBy, kind: "extract", input: { fileId, kind: file.kind }, durationMs: Date.now() - started, status: "failed", error: msg });
  }
}

const SYSTEM = `You extract product data from an exporter's catalogue / price list / company profile into structured product cards.

Rules
- One card per distinct model number or SKU. Skip marketing fluff and anything that is not a sellable product.
- Copy values exactly as written (keep units, currency, incoterm). Do not convert, estimate, or infer.
- Every value must carry the page number it came from and a short verbatim quote from that page. If a fact is not in the text, leave the field null — never guess.
- Keep the catalogue's language for names and specs (Chinese stays Chinese, English stays English).
- Prefer at most 40 cards per call; if there are more, pick the ones with the richest data and mention the rest in notes.`;

async function extractWithModel(file: KFile) {
  const chunks = chunkPages(file.pages, 60_000);
  const all: ExtractedCardT[] = [];
  let input_tokens = 0, output_tokens = 0;
  for (const chunk of chunks) {
    const doc = chunk.map((p) => `<page n="${p.page}"${p.label ? ` label="${p.label}"` : ""}>\n${p.text}\n</page>`).join("\n\n");
    const { parsed, usage } = await structured(ExtractedCards, {
      name: "product_cards", maxTokens: 16000, system: SYSTEM,
      user: `File: ${file.name} (${file.kind})\n\n${doc}\n\nExtract the product cards.`,
    });
    all.push(...parsed.cards);
    input_tokens += usage?.input_tokens ?? 0; output_tokens += usage?.output_tokens ?? 0;
  }
  return { cards: dedupe(all), usage: { input_tokens, output_tokens } };
}

function chunkPages(pages: PageText[], maxChars: number): PageText[][] {
  const out: PageText[][] = []; let cur: PageText[] = []; let n = 0;
  for (const p of pages) {
    if (n + p.text.length > maxChars && cur.length) { out.push(cur); cur = []; n = 0; }
    cur.push(p); n += p.text.length;
  }
  if (cur.length) out.push(cur);
  return out.length ? out : [[]];
}

function dedupe(cards: ExtractedCardT[]) {
  const seen = new Map<string, ExtractedCardT>();
  for (const c of cards) { const k = c.model.trim().toLowerCase(); if (!seen.has(k)) seen.set(k, c); }
  return [...seen.values()];
}

function toRow(c: ExtractedCardT, file: KFile): typeof productCards.$inferInsert {
  const src = (s?: { page: number; quote: string } | null): CardSource | undefined => s ? { fileId: file.id, fileName: file.name, page: s.page, quote: s.quote } : undefined;
  const specs: CardSpecs = {};
  for (const s of c.specs) specs[s.key] = { value: s.value, source: src(s.source) };
  const sources: CardSource[] = [];
  const pages = new Set<number>();
  for (const s of [...c.specs.map((x) => x.source), c.priceRange?.source, c.moq?.source, c.certs?.source, c.leadTime?.source, c.packing?.source]) if (s && !pages.has(s.page)) { pages.add(s.page); sources.push(src(s)!); }
  return {
    orgId: file.orgId, fileId: file.id, model: c.model, name: c.name, category: c.category, description: c.description, specs,
    priceRange: c.priceRange ? { value: c.priceRange.value, source: src(c.priceRange.source) } : null,
    moq: c.moq ? { value: c.moq.value, source: src(c.moq.source) } : null,
    certs: c.certs ? { value: c.certs.value, source: src(c.certs.source) } : null,
    leadTime: c.leadTime ? { value: c.leadTime.value, source: src(c.leadTime.source) } : null,
    packing: c.packing ? { value: c.packing.value, source: src(c.packing.source) } : null,
    sources, approved: false,
  };
}

// ---------- deterministic table parser (xlsx / csv) ----------
const COL = {
  model: /^(model|sku|item\s*no|item|型号|货号|编号|part\s*no|p\/n|code)/i,
  name: /^(name|product|description|品名|名称|产品|desc)/i,
  price: /(price|单价|价格|fob|cif|exw|usd|eur|rmb|\$)/i,
  moq: /(moq|起订|最小订购|min.*order)/i,
  lead: /(lead\s*time|delivery|交期|交货|days)/i,
  certs: /(cert|认证|标准|standard)/i,
  packing: /(pack|包装|carton|ctn|箱)/i,
  category: /(category|类别|系列|series|type)/i,
};
/** A sheet's cells by row, read back from the text sheetsToPrompt wrote ("A2=K-200 | C2=10"). Empty cells are "". */
function tableRows(text: string): string[][] {
  const rows = new Map<string, string[]>();
  for (const [, letters, row, value] of text.matchAll(/(?:^|\n| \| )([A-Z]{1,3})(\d+)=([\s\S]*?)(?=\n[A-Z]{1,3}\d+=| \| [A-Z]{1,3}\d+=|\n\(内容过长，已截断\)|$)/g)) {
    const column = [...letters].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1;
    const cells = rows.get(row) ?? [];
    cells[column] = value.replace(/\s+/g, " ").trim();
    rows.set(row, cells);
  }
  return [...rows.values()].map((cells) => Array.from(cells, (c) => c ?? ""));
}

const headerRow = (rows: string[][]) => rows.findIndex((r) => r.filter(Boolean).length >= 2 && r.some((c) => COL.model.test(c)));

const HAS_CURRENCY = /[a-z\p{Sc}元]|人民币|美金/iu;
const PRICE_WORD = String.raw`(?:unit\s*)?price|单?价|报价|售价`;
const UNIT_WORD = "pcs?|pieces?|sets?|units?|pairs?|rolls?|box(?:es)?|cartons?|ctns?|kgs?|g|tons?|mt|t|m|m2|m3|cbm|sqm|㎡|m²|m³|台|件|个|套|只|张|箱|米|吨|公斤|千克|平方米|平方|立方米|立方|对|双|卷|根|块|片|支|条|把|瓶|包|袋|打|组|副";
/** What a price header can add to a bare number: a currency, a trade or tax term, or the unit the price is for. */
const PRICE_TERMS = [
  /\p{Sc}|(?<!单)元|人民币|美金|英镑|港币|港纸|卢布|卢比|dollar|yuan/iu,
  /(?:usd|eur|rmb|cny|gbp|fob|cif|exw)(?![a-z])/i,
  /(?<![a-z])(?:euros?|cnh|jpy|krw|hkd|twd|ntd|sgd|myr|thb|vnd|idr|php|inr|aud|nzd|cad|chf|sek|nok|dkk|pln|czk|huf|try|rub|uah|aed|sar|ils|egp|zar|ngn|kes|brl|mxn|clp|cop|ars|pen)(?![a-z])/i,
  /(?<![a-z])(?:cfr|cnf|c&f|c&i|fca|fas|cpt|cip|dap|dpu|dat|ddp|ddu|ex[\s-]*works|ex[\s-]*factory|vat|tax)(?![a-z])|离岸|到岸|出厂|到厂|含税|未税|含运/i,
  new RegExp(String.raw`[/／]\s*(?!${PRICE_WORD})[^\s/／]|(?<![a-z])per(?![a-z])|每|[(（[]\s*(?:${UNIT_WORD})\s*[)）\]]`, "i"),
];

/** The price as the table gives it. A bare number keeps its header when the header says what the number means. */
function priceText(cell: string, header: string): string {
  return !HAS_CURRENCY.test(cell) && PRICE_TERMS.some((re) => re.test(header)) ? `${cell} (${header})` : cell;
}

/** Why a file that was read gave no cards, as an interface string that also says what to do about it. */
export function noCardsReason({ kind, pages }: Pick<KFile, "kind" | "pages">): string {
  if (kind === "image") return "图片不会整理成产品卡片。请传 Excel、CSV、PDF、PPT 或 Word。";
  if (kind !== "xlsx" && kind !== "csv") return "AI 没有在里面找到产品。请换一份写有型号的资料，或者在「产品卡片」里手工录入。";
  if (cardsFromTables(pages).length) return "这份表格现在能整理出卡片了，请点「重新抽取」。";
  if (pages.some((p) => headerRow(tableRows(p.text)) >= 0)) return "找到了表头，但型号那一列下面是空的。请每行填一个产品和它的型号，再重新上传。";
  return "没有找到产品表头。表头要有一列以「型号」「货号」「Model」或「SKU」开头，旁边至少还有一列，例如品名或价格。改好后请重新上传。";
}

export function cardsFromTables(pages: PageText[]): ExtractedCardT[] {
  const out: ExtractedCardT[] = [];
  for (const p of pages) {
    const rows = tableRows(p.text);
    const hi = headerRow(rows);
    if (hi < 0) continue;
    const header = rows[hi];
    const idx = (re: RegExp) => header.findIndex((h) => re.test(h));
    const iModel = idx(COL.model), iName = idx(COL.name), iPrice = idx(COL.price), iMoq = idx(COL.moq), iLead = idx(COL.lead), iCerts = idx(COL.certs), iPack = idx(COL.packing), iCat = idx(COL.category);
    const known = new Set([iModel, iName, iPrice, iMoq, iLead, iCerts, iPack, iCat].filter((i) => i >= 0));
    for (let r = hi + 1; r < rows.length; r++) {
      const row = rows[r]; const model = row[iModel];
      if (!model) continue;
      const src = { page: p.page, quote: row.filter(Boolean).join(" | ").slice(0, 120) };
      const specs = header.map((h, i) => ({ h, i })).filter(({ h, i }) => h && !known.has(i) && row[i]).map(({ h, i }) => ({ key: h, value: row[i], source: src }));
      out.push({
        model, name: iName >= 0 && row[iName] ? row[iName] : model, category: iCat >= 0 ? row[iCat] || null : null, description: null, specs,
        priceRange: iPrice >= 0 && row[iPrice] ? { value: priceText(row[iPrice], header[iPrice]), source: src } : null,
        moq: iMoq >= 0 && row[iMoq] ? { value: row[iMoq], source: src } : null,
        certs: iCerts >= 0 && row[iCerts] ? { value: row[iCerts].split(/[,，;/、]/).map((s) => s.trim()).filter(Boolean), source: src } : null,
        leadTime: iLead >= 0 && row[iLead] ? { value: row[iLead], source: src } : null,
        packing: iPack >= 0 && row[iPack] ? { value: row[iPack], source: src } : null,
      });
    }
  }
  return dedupe(out);
}

/** Mock extractor for local runs without an API key: model-number-looking tokens + "key: value" lines nearby. */
export function mockCards(pages: PageText[]): ExtractedCardT[] {
  const out: ExtractedCardT[] = [];
  for (const p of pages) {
    const lines = p.text.split("\n");
    lines.forEach((line, i) => {
      const m = line.match(/^\s*([A-Z]{1,4}-?\d{1,5}(?:-[A-Z]{1,3})?)\b/);
      if (!m || out.some((c) => c.model === m[1])) return;
      const window = lines.slice(i, i + 8);
      const kv = window.map((l) => l.match(/^\s*([^:：|]{2,30})[:：]\s*(.{1,80})$/)).filter(Boolean) as RegExpMatchArray[];
      const src = (q: string) => ({ page: p.page, quote: q.slice(0, 120) });
      const find = (re: RegExp) => kv.find((x) => re.test(x[1]));
      const price = find(COL.price), moq = find(COL.moq), lead = find(COL.lead), certs = find(COL.certs);
      out.push({
        model: m[1], name: line.replace(m[0], "").replace(/[-–—:|]+/g, " ").trim() || m[1], category: null, description: null,
        specs: kv.filter((x) => ![price, moq, lead, certs].includes(x)).slice(0, 6).map((x) => ({ key: x[1].trim(), value: x[2].trim(), source: src(x[0]) })),
        priceRange: price ? { value: price[2].trim(), source: src(price[0]) } : null,
        moq: moq ? { value: moq[2].trim(), source: src(moq[0]) } : null,
        certs: certs ? { value: certs[2].split(/[,，;/、]/).map((s) => s.trim()).filter(Boolean), source: src(certs[0]) } : null,
        leadTime: lead ? { value: lead[2].trim(), source: src(lead[0]) } : null,
        packing: null,
      });
    });
  }
  return out;
}
