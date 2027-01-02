// Knowledge file → product cards. Spreadsheets are parsed deterministically; prose (PDF / PPTX / DOCX / URL) goes through the model
// with a schema that forces a page + quote for every value.
import { and, eq } from "drizzle-orm";
import * as XLSX from "xlsx";
import { db, withTransaction } from "@/lib/db";
import { knowledgeFiles, productCards, type CardSource, type CardSpecs, type PageText } from "@/lib/db/schema";
import { addUsage, structured, MOCK, logRun, describeAiError, type Usage } from "./client";
import { ExtractedCards, type ExtractedCardT } from "./schemas";
import { cleanText, msg, type Message } from "@/lib/i18n/errors";
import { deadline, TURN_BUDGET_MS } from "@/lib/time-budget";
import { internalWords, isInternalName } from "@/lib/knowledge/internal";
import { inProgress, stageOf } from "@/lib/knowledge/progress";
import { COL, firstValue, headerRow, headerText, internalColumns, isName, modelColumns, withoutBrackets } from "@/lib/knowledge/table-header";

type KFile = typeof knowledgeFiles.$inferSelect;
/** The cards of a file, internal column names left out of them, and product rows left out for having no model. */
type Extraction = { cards: ExtractedCardT[]; skipped: string[]; noModel: number };

export function skippedColumns(error: Message | null): string[] {
  return error?.code === "cards.skipped" || error?.code === "cards.skippedAndNoModel" ? error.params.columns : [];
}

export function noModelCount(error: Message | null): number {
  return error?.code === "cards.noModel" || error?.code === "cards.skippedAndNoModel" ? error.params.n : 0;
}

/** A file one extraction has taken for itself. `kept`: the internal columns someone asked to have in its cards. */
export type Run = { file: KFile; kept: string[] };

/**
 * Takes a file for one extraction, or gives null when it is not to be had. "first" takes a file nobody has extracted yet;
 * "again" one that is not being extracted; a column, one whose cards leave that column out. Report files never feed
 * product cards. Whoever comes second waits for the first at the row's lock, and then finds the file taken.
 */
export const takeFile = (orgId: string, fileId: string, how: "first" | "again" | { column: string }): Promise<Run | null> => withTransaction(async (tx) => {
  const [f] = await tx.select().from(knowledgeFiles).where(and(eq(knowledgeFiles.id, fileId), eq(knowledgeFiles.orgId, orgId), eq(knowledgeFiles.purpose, "knowledge"))).for("update");
  if (!f || (how === "first" ? f.status !== "uploaded" : inProgress(stageOf(f)))) return null;
  let kept: string[] = [];
  if (typeof how === "object") {
    if (!skippedColumns(f.error).includes(how.column) || !isInternalName(how.column)) return null;
    const cards = await tx.select({ specs: productCards.specs }).from(productCards).where(eq(productCards.fileId, fileId));
    kept = unique([...cards.flatMap((c) => Object.keys(c.specs)).filter(isInternalName), how.column]);
  }
  const [file] = await tx.update(knowledgeFiles).set({ status: "extracting", error: null, updatedAt: new Date() }).where(eq(knowledgeFiles.id, fileId)).returning();
  return { file, kept };
});

/** Extracts a file that was just added, by a request that began at `requestedAt`. */
export async function extractNewFile(orgId: string, fileId: string, requestedAt: number) {
  const run = await takeFile(orgId, fileId, "first");
  if (run) await extractCardsForFile(run, requestedAt);
}

/**
 * Extracts the cards of a file taken with takeFile. Once someone else has taken or deleted the file, it writes nothing there.
 * This runs in after(), whose time the request has already spent a part of: `requestedAt` is when that began, unless
 * taking the file was the first it did.
 */
export async function extractCardsForFile({ file, kept }: Run, requestedAt = file.updatedAt.getTime()) {
  const fileId = file.id;
  // set when the file was taken, and by nobody until it is done or taken again
  const stillMine = and(eq(knowledgeFiles.id, fileId), eq(knowledgeFiles.status, "extracting"), eq(knowledgeFiles.updatedAt, file.updatedAt));
  const started = Date.now();
  // these are read by their header row, or not at all: no model is asked
  const model = file.kind === "xlsx" || file.kind === "csv" || file.kind === "image" ? null : undefined;
  try {
    let cards: ExtractedCardT[] = [], skipped: string[] = [], noModel = 0;
    let usage: Usage | null = null;
    if (file.kind === "xlsx" || file.kind === "csv") ({ cards, skipped, noModel } = readTables(file.pages, kept));
    else if (file.kind === "image") cards = [];
    else if (MOCK) ({ cards, skipped } = withoutInternal(mockCards(file.pages), kept));
    else {
      const r = await extractWithModel(file, kept, deadline(TURN_BUDGET_MS, requestedAt));
      cards = r.cards; usage = r.usage;
      skipped = r.skipped;
    }
    const notice = cards.length
      ? skipped.length && noModel ? msg("cards.skippedAndNoModel", { n: noModel, columns: skipped })
      : skipped.length ? msg("cards.skipped", { columns: skipped })
      : noModel ? msg("cards.noModel", { n: noModel })
      : null
      : null;
    await withTransaction(async (tx) => {
      const done = await tx.update(knowledgeFiles).set({ status: "ready", error: notice, cardsExtracted: cards.length, updatedAt: new Date() }).where(stillMine).returning({ id: knowledgeFiles.id });
      if (!done.length) return;
      await tx.delete(productCards).where(eq(productCards.fileId, fileId));
      if (cards.length) await tx.insert(productCards).values(cards.map((c) => toRow(c, file)));
    });
    await logRun({ orgId: file.orgId, userId: file.uploadedBy, kind: "extract", input: { fileId, kind: file.kind, pages: file.pageCount }, model, usage, durationMs: Date.now() - started, status: "ok" });
  } catch (e) {
    const error = describeAiError(e, { stage: "extract", file: fileId, afterMs: Date.now() - started });
    await db.update(knowledgeFiles).set({ status: "failed", error, updatedAt: new Date() }).where(stillMine);
    await logRun({ orgId: file.orgId, userId: file.uploadedBy, kind: "extract", input: { fileId, kind: file.kind }, model, durationMs: Date.now() - started, status: "failed", error });
  }
}

const SYSTEM = `You extract product data from an exporter's catalogue / price list / company profile into structured product cards.

Rules
- One card per distinct model number or SKU. Skip marketing fluff and anything that is not a sellable product.
- Copy values exactly as written (keep units, currency, incoterm). Do not convert, estimate, or infer.
- Every value must carry the page number it came from and a short verbatim quote from that page. If a fact is not in the text, leave the field null — never guess.
- Leave out what the company keeps from its customers: its cost, purchase or lowest price, margin, profit or commission, and anything marked internal, confidential or not to be shared. Put it in no field and no quote, and list its name, never its value, in skipped. The inside of a product (internal diameter, 内部尺寸) is an ordinary spec. A CIF or CFR price ("cost, insurance and freight"), a price that includes commission, and a tooling or sample charge are what the customer pays: keep them.
- Keep the catalogue's language for names and specs (Chinese stays Chinese, English stays English).
- Prefer at most 40 cards per call; if there are more, pick the ones with the richest data and mention the rest in notes.`;

async function extractWithModel(file: KFile, kept: string[], signal: AbortSignal) {
  const chunks = chunkPages(file.pages, 60_000);
  const all: ExtractedCardT[] = [], skipped: string[] = [];
  const asked = kept.length ? `\n\nThe company has asked for these fields although they look internal. Put each in specs under exactly this name: ${JSON.stringify(kept)}` : "";
  let used: Usage | null = null;
  for (const chunk of chunks) {
    const doc = chunk.map((p) => `<page n="${p.page}"${p.label ? ` label="${p.label}"` : ""}>\n${p.text}\n</page>`).join("\n\n") + asked;
    const { parsed, usage } = await structured(ExtractedCards, {
      name: "product_cards", maxTokens: 16000, system: SYSTEM, signal,
      user: `File: ${file.name} (${file.kind})\n\n${doc}\n\nExtract the product cards.`,
    });
    all.push(...parsed.cards);
    skipped.push(...parsed.skipped);
    used = addUsage(used, usage);
  }
  const { cards, skipped: left } = withoutInternal(all, kept, skipped);
  return { cards: cards.filter(isNews()), skipped: left, usage: used };
}

const unique = (names: string[]) => [...new Set(names)];
const withoutValue = (name: string) => cleanText(name.replace(/[:：=][^]*$/, "").replace(/\d[\d.,]*/g, ""));

/**
 * What the model returned, less what is internal by its name or by the text quoted for it. The model is told to leave
 * that out; this is for when it does not. `named` is what it says it left out.
 */
function withoutInternal(cards: ExtractedCardT[], kept: string[], named: string[] = []): Extraction {
  const skipped = named.map(withoutValue);
  const clean = cards.map((card) => {
    const dropped: string[] = [];
    // An empty value would be found between any two letters and blot out every other quote.
    const drop = (name: string, value: string) => { skipped.push(name); if (value.trim()) dropped.push(value); return null; };
    const checked = <F extends { value: string | string[]; source: { page: number; quote: string } }>(field: F | null): F | null => {
      if (!field) return null;
      const parts = field.source.quote.split(/\s*(?:[|｜;；\n。]|[,，、](?!\d|\s*(?:(?:and|&)\s*)?(?:insurance|freight|保险|海?运费)))\s*/i).filter(Boolean);
      const words = parts.map(internalWords).find(Boolean);
      if (!words) return field;
      const open = parts.filter((p) => !internalWords(p));
      const values = [field.value].flat();
      if (values.every((v) => open.some((p) => p.includes(v)))) return { ...field, source: { ...field.source, quote: open.join(" | ") } };
      return drop(words, values.filter((v) => v.trim()).join(", "));
    };
    const specs = card.specs.flatMap((s) => {
      if (kept.includes(cleanText(s.key))) return [s];
      if (isInternalName(s.key)) { drop(withoutValue(s.key), s.value); return []; }
      return checked(s) ?? [];
    });
    const said = card.description && internalWords(card.description);
    const description = said ? drop(said, card.description!) : card.description;
    const rest = { priceRange: checked(card.priceRange), moq: checked(card.moq), certs: checked(card.certs), leadTime: checked(card.leadTime), packing: checked(card.packing) };
    // The quote of another field can be the whole row, where nothing says which number is the cost.
    const hide = <F extends { source: { page: number; quote: string } }>(field: F | null): F | null => field && {
      ...field, source: { ...field.source, quote: dropped.reduce((q, v) => q.replace(new RegExp(`(?<![\\d.])${v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\d)`, "g"), "…"), field.source.quote) },
    };
    return { ...card, description, specs: specs.map((s) => hide(s)!), priceRange: hide(rest.priceRange), moq: hide(rest.moq), certs: hide(rest.certs), leadTime: hide(rest.leadTime), packing: hide(rest.packing) };
  });
  return { cards: clean, skipped: unique(skipped).filter((name) => !kept.includes(name)), noModel: 0 };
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

/** What a card says, apart from where it was read. Two specs of one name are stored as one, so they count as one here. */
function content({ model, name, category, description, specs, priceRange, moq, certs, leadTime, packing }: ExtractedCardT): string {
  return JSON.stringify([
    model.trim().toLowerCase(), name === model ? null : name, category, description,
    ...[priceRange, moq, certs, leadTime, packing].map((f) => f?.value ?? null),
    Object.entries(Object.fromEntries(specs.map((s) => [s.key, s.value]))).sort(([a], [b]) => (a < b ? -1 : 1)),
  ]);
}

/**
 * Asked of a file's cards one after the other, once nothing internal is left in them: false for one that says what an
 * earlier one said. One model with other facts is news: which row counts is for a person to say.
 */
function isNews(): (card: ExtractedCardT) => boolean {
  const said = new Set<string>();
  return (card) => said.size < said.add(content(card)).size;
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
/** A sheet's cells by row with 0-based Excel row index, read back from sheetsToPrompt ("A2=K-200 | C2=10"). */
function indexedRows(text: string): { r: number; cells: string[] }[] {
  const rows = new Map<number, string[]>();
  for (const [, letters, row, value] of text.matchAll(/(?:^|\n| \| )([A-Z]{1,3})(\d+)=([\s\S]*?)(?=\n[A-Z]{1,3}\d+=| \| [A-Z]{1,3}\d+=|\n\(内容过长，已截断\)|$)/g)) {
    const r = Number(row) - 1;
    const column = [...letters].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1;
    const cells = rows.get(r) ?? [];
    cells[column] = value.replace(/\s+/g, " ").trim();
    rows.set(r, cells);
  }
  return [...rows.entries()].map(([r, cells]) => ({ r, cells: Array.from(cells, (c) => c ?? "") }));
}
const tableRows = (text: string): string[][] => indexedRows(text).map((x) => x.cells);

const BRAND_COL = /(?:brand|品牌|商标)/i;
const NOTE_CELL = /^(?:注|备注|说明|提示|温馨提示|notes?|remarks?)\s*[:：]?$/i;

function parseMerges(merges?: string[]): XLSX.Range[] {
  if (!merges?.length) return [];
  return merges.flatMap((m) => {
    try { return [XLSX.utils.decode_range(m)]; } catch { return []; }
  });
}

const ITEM_NAMES = [/^item[\s_/-]*(?:names?(?![a-z])|品名|名称)/i, /^item[\s_-]*desc/i, /^items?$/i];
/** The column with the product name. "Item" headers are names when no column says so itself and they hold words. */
function nameColumn(header: string[], rows: string[][], model: number): number {
  const own = header.findIndex((h, i) => i !== model && isName(h));
  if (own >= 0) return own;
  for (const re of ITEM_NAMES) {
    const item = header.findIndex((h, i) => re.test(withoutBrackets(h)) && /\p{L}/u.test(firstValue(rows, i)));
    if (item >= 0) return item === model ? -1 : item;
  }
  return -1;
}

const TOTAL_ZH = /(?:小计|合计|总计|共计|汇总|总金额|总价)/;
const TOTAL_EN = /(?:\b(?:sub|grand)[\s-]*total\b|^total(?:\s*(?:[:：(（].*|(?:amount|qty|quantity|price|usd|eur|rmb|cny|gbp|sum|cost|value)\b.*))?$)/i;
const isTotal = (cell: string) => {
  const t = headerText(cell);
  return TOTAL_ZH.test(t) || TOTAL_EN.test(t);
};

const HAS_CURRENCY = /[a-z\p{Sc}元]|人民币|美金/iu;
const PRICE_WORD = String.raw`(?:unit\s*)?price|单?价|报价|售价`;
const UNIT_WORD = "pcs?|pieces?|sets?|units?|pairs?|rolls?|box(?:es)?|cartons?|ctns?|kgs?|g|tons?|mt|t|m|m2|m3|cbm|sqm|㎡|m²|m³|台|件|个|套|只|张|箱|米|吨|公斤|千克|平方米|平方|立方米|立方|对|双|卷|根|块|片|支|条|把|瓶|包|袋|打|组|副";
/** What a price header can add to a bare number: a currency, a trade or tax term, or the unit the price is for. */
const PRICE_TERMS = [
  /\p{Sc}|(?<!单)元|人民币|美金|英镑|港币|港纸|卢布|卢比|dollar|yuan/iu,
  /(?:usd|eur|rmb|cny|gbp|fob|cif|exw)(?![a-z])|(?:fob|cif|cfr)c\d/i,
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
  return "没有找到产品表头。表头要有一列写「型号」「产品型号」「货号」「Model」或「SKU」，旁边至少还有一列，例如品名或价格。「适用型号」这样的列不算。改好后请重新上传。";
}

export const cardsFromTables = (pages: PageText[]): ExtractedCardT[] => readTables(pages, []).cards;

/** The cards of a file's tables. An internal column is left out unless `kept` names it; then it is a spec, whatever else its header says. */
function readTables(pages: PageText[], kept: string[]): Extraction {
  const out: ExtractedCardT[] = [];
  const skipped: string[] = [];
  let noModel = 0;
  const news = isNews();
  for (const p of pages) {
    const indexed = indexedRows(p.text);
    const rows = indexed.map((x) => x.cells);
    const hi = headerRow(rows);
    if (hi < 0) continue;
    const headerExcelRow = indexed[hi].r;
    const rowByExcel = new Map(indexed.map((x) => [x.r, x.cells]));
    const sheetMerges = parseMerges(p.merges);
    const mergedHit = (r: number, col: number): XLSX.Range | undefined => {
      if (col < 0 || !sheetMerges.length) return undefined;
      return sheetMerges.find((m) => m.s.c === col && m.e.c === col && m.s.r > headerExcelRow && m.s.r < r && r <= m.e.r);
    };
    const mergedValue = (r: number, col: number): string => {
      const hit = mergedHit(r, col);
      return hit ? (rowByExcel.get(hit.s.r)?.[col] ?? "") : "";
    };
    const header = rows[hi];
    const body = indexed.slice(hi + 1);
    const bodyCells = body.map((x) => x.cells);
    const { model: iModel, code: iCode } = modelColumns(header, bodyCells);
    const internal = internalColumns(rows, hi, (i) => i === iModel || i === iCode, iModel);
    const open = header.map((h, i) => (internal.has(i) ? "" : h));
    const openCols = open.flatMap((h, i) => (h && i !== iModel ? [i] : []));
    const asked = [...internal].filter(([, name]) => kept.includes(name));
    const before = out.length;
    const idx = (re: RegExp) => open.findIndex((h, i) => i !== iModel && re.test(h));
    const iName = nameColumn(open, bodyCells, iModel), iPrice = idx(COL.price), iMoq = idx(COL.moq), iLead = idx(COL.lead), iCerts = idx(COL.certs), iPack = idx(COL.packing), iCat = idx(COL.category);
    const known = new Set([iModel, iName, iPrice, iMoq, iLead, iCerts, iPack, iCat].filter((i) => i >= 0));
    const findMergedModel = (r: number) => {
      for (const col of [iModel, iCode]) {
        const hit = mergedHit(r, col);
        const anchor = hit ? rowByExcel.get(hit.s.r) : undefined;
        const value = anchor?.[col] ?? "";
        if (hit && anchor && value) return { value, anchor };
      }
      return null;
    };
    for (let bi = 0; bi < body.length; bi++) {
      const { r, cells: row } = body[bi];
      const ownModel = row[iModel];
      const hasOwnCode = iCode >= 0 && Boolean(row[iCode]) && !isTotal(row[iName] ?? "") && row.filter(Boolean).length >= 2;
      // A row with its own model is a product whatever its other cells say: TOTAL is also a brand.
      let model = ownModel || (hasOwnCode ? row[iCode] : "");
      if (!model) {
        const ownOpenCols = openCols.filter((i) => Boolean(row[i]));
        if (!ownOpenCols.length) continue;
        if (bi === 0 && row.every((c) => !/\d/.test(c)) && sheetMerges.some((m) => m.s.r === headerExcelRow && m.e.r >= r)) continue;
        if (row.some((c, i) => c && i !== iModel && !BRAND_COL.test(header[i] ?? "") && isTotal(c))) continue;
        const firstOwn = row.find(Boolean) ?? "";
        if (!(iPrice >= 0 && row[iPrice]) && NOTE_CELL.test(headerText(firstOwn))) continue;
        if (ownOpenCols.length === 1 && sheetMerges.some((m) => m.s.r <= r && r <= m.e.r && m.e.c > m.s.c && m.s.c === ownOpenCols[0])) continue;

        const inherited = findMergedModel(r);
        const filledNonModel = openCols.filter((i) => Boolean(row[i] || mergedValue(r, i))).length;
        const minFilled = Math.min(2, Math.max(header.length, row.length) - 1);
        if (!inherited) {
          if (filledNonModel >= minFilled) noModel++;
          continue;
        }
        if (isTotal(inherited.value)) continue;
        if (filledNonModel < minFilled) {
          if (!(ownOpenCols.length === 1 && ownOpenCols[0] === iName && !/\d/.test(row[iName]))) noModel++;
          continue;
        }
        // When a merged-model row lacks the anchor's price and carries a different unmerged name, it is ambiguous: leave it out and report it.
        const missingPrice = iPrice >= 0 && Boolean(inherited.anchor[iPrice]) && !row[iPrice] && !mergedValue(r, iPrice);
        const differentName = iName >= 0 && !mergedValue(r, iName) && row[iName] !== (inherited.anchor[iName] ?? "");
        if (missingPrice && differentName) {
          noModel++;
          continue;
        }
        model = inherited.value;
      }
      if (isTotal(model)) continue;
      const cell = (i: number) => (i >= 0 ? row[i] || mergedValue(r, i) : "");
      const src = { page: p.page, quote: open.flatMap((h, i) => (h && cell(i) ? [cell(i)] : [])).join(" | ").slice(0, 120) };
      const specs = open.map((h, i) => ({ h, i })).filter(({ h, i }) => h && !known.has(i) && cell(i)).map(({ h, i }) => ({ key: h, value: cell(i), source: src }));
      for (const [i, name] of asked) if (cell(i)) specs.push({ key: name, value: cell(i), source: { page: p.page, quote: `${model} | ${cell(i)}`.slice(0, 120) } });
      const card: ExtractedCardT = {
        model, name: cell(iName) || model, category: iCat >= 0 ? cell(iCat) || null : null, description: null, specs,
        priceRange: iPrice >= 0 && cell(iPrice) ? { value: priceText(cell(iPrice), header[iPrice]), source: src } : null,
        moq: iMoq >= 0 && cell(iMoq) ? { value: cell(iMoq), source: src } : null,
        certs: iCerts >= 0 && cell(iCerts) ? { value: cell(iCerts).split(/[,，;/、]/).map((s) => s.trim()).filter(Boolean), source: src } : null,
        leadTime: iLead >= 0 && cell(iLead) ? { value: cell(iLead), source: src } : null,
        packing: iPack >= 0 && cell(iPack) ? { value: cell(iPack), source: src } : null,
      };
      if (news(card)) out.push(card);
    }
    if (out.length > before) skipped.push(...[...internal.values()].filter((name) => !kept.includes(name)));
  }
  return { cards: out, skipped: unique(skipped), noModel };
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
      const find = (re: RegExp) => kv.find((x) => re.test(x[1]) && !isInternalName(x[1]));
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
