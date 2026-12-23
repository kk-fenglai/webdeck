// Knowledge file → product cards. Spreadsheets are parsed deterministically; prose (PDF / PPTX / DOCX / URL) goes through the model
// with a schema that forces a page + quote for every value.
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { knowledgeFiles, productCards, type CardSource, type CardSpecs, type PageText } from "@/lib/db/schema";
import { structured, MOCK, logRun, describeAiError } from "./client";
import { ExtractedCards, type ExtractedCardT } from "./schemas";
import { cleanText, msg } from "@/lib/i18n/errors";
import { internalWords, isInternalName } from "@/lib/knowledge/internal";

type KFile = typeof knowledgeFiles.$inferSelect;
/** The cards of a file, and the names of what was left out of them as internal. Names only: a value goes nowhere. */
type Extraction = { cards: ExtractedCardT[]; skipped: string[] };

/** The internal columns someone asked to have in this file's cards (addColumnBack). */
const columnsKept = ({ error }: KFile): string[] => (error?.code === "cards.adding" ? error.params.columns : []);

export async function extractCardsForFile(fileId: string) {
  const [file] = await db.select().from(knowledgeFiles).where(eq(knowledgeFiles.id, fileId)).limit(1);
  if (!file || file.purpose !== "knowledge") return; // report files never feed product cards
  await db.update(knowledgeFiles).set({ status: "extracting", error: null, updatedAt: new Date() }).where(eq(knowledgeFiles.id, fileId));
  const started = Date.now();
  try {
    let cards: ExtractedCardT[] = [], skipped: string[] = [];
    let usage: { input_tokens: number; output_tokens: number } | null = null;
    if (file.kind === "xlsx" || file.kind === "csv") ({ cards, skipped } = readTables(file.pages, columnsKept(file)));
    else if (file.kind === "image") cards = [];
    else if (MOCK) ({ cards, skipped } = withoutInternal(mockCards(file.pages), columnsKept(file)));
    else {
      const r = await extractWithModel(file);
      cards = r.cards; usage = r.usage;
      skipped = r.skipped;
    }
    // replace previous cards from this file
    await db.delete(productCards).where(eq(productCards.fileId, fileId));
    if (cards.length) {
      await db.insert(productCards).values(cards.map((c) => toRow(c, file)));
    }
    await db.update(knowledgeFiles).set({ status: "ready", error: skipped.length ? msg("cards.skipped", { columns: skipped }) : null, cardsExtracted: cards.length, updatedAt: new Date() }).where(eq(knowledgeFiles.id, fileId));
    await logRun({ orgId: file.orgId, userId: file.uploadedBy, kind: "extract", input: { fileId, kind: file.kind, pages: file.pageCount }, usage, durationMs: Date.now() - started, status: "ok" });
  } catch (e) {
    const error = describeAiError(e, { stage: "extract", file: fileId, afterMs: Date.now() - started });
    await db.update(knowledgeFiles).set({ status: "failed", error, updatedAt: new Date() }).where(eq(knowledgeFiles.id, fileId));
    await logRun({ orgId: file.orgId, userId: file.uploadedBy, kind: "extract", input: { fileId, kind: file.kind }, durationMs: Date.now() - started, status: "failed", error });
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

async function extractWithModel(file: KFile) {
  const chunks = chunkPages(file.pages, 60_000);
  const all: ExtractedCardT[] = [], skipped: string[] = [];
  const kept = columnsKept(file);
  const asked = kept.length ? `\n\nThe company has asked for these fields although they look internal. Put each in specs under exactly this name: ${JSON.stringify(kept)}` : "";
  let input_tokens = 0, output_tokens = 0;
  for (const chunk of chunks) {
    const doc = chunk.map((p) => `<page n="${p.page}"${p.label ? ` label="${p.label}"` : ""}>\n${p.text}\n</page>`).join("\n\n") + asked;
    const { parsed, usage } = await structured(ExtractedCards, {
      name: "product_cards", maxTokens: 16000, system: SYSTEM,
      user: `File: ${file.name} (${file.kind})\n\n${doc}\n\nExtract the product cards.`,
    });
    all.push(...parsed.cards);
    skipped.push(...parsed.skipped);
    input_tokens += usage?.input_tokens ?? 0; output_tokens += usage?.output_tokens ?? 0;
  }
  return { ...withoutInternal(dedupe(all), kept, skipped), usage: { input_tokens, output_tokens } };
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
    const drop = (name: string, value: string) => { skipped.push(name); dropped.push(value); return null; };
    const checked = <F extends { value: string | string[]; source: { page: number; quote: string } }>(field: F | null): F | null => {
      if (!field) return null;
      const parts = field.source.quote.split(/\s*(?:[|｜;；\n。]|[,，、](?!\d|\s*(?:(?:and|&)\s*)?(?:insurance|freight|保险|海?运费)))\s*/i).filter(Boolean);
      const words = parts.map(internalWords).find(Boolean);
      if (!words) return field;
      const open = parts.filter((p) => !internalWords(p));
      const values = [field.value].flat();
      if (values.every((v) => open.some((p) => p.includes(v)))) return { ...field, source: { ...field.source, quote: open.join(" | ") } };
      return drop(words, values.join(", "));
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
  return { cards: clean, skipped: unique(skipped).filter((name) => !kept.includes(name)) };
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
  name: /^(name|product|description|品名|名称|产品|desc)/i,
  price: /(price|单价|价格|fob|cif|exw|(?<![a-z])(?:cfr|cnf|c&f)(?![a-z])|cost (?:and|&) freight|成本加(?:保险费?)?加?运费|usd|eur|rmb|\$)/i,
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

/** The names of a column that identifies the product, best first. A table with several takes the best, then the leftmost. */
const MODEL_NAMES = [
  // Next to a part number, a plain "Model" may be the machine the part fits, so the leftmost of the two wins.
  String.raw`model|型号|part\s*no|p\/n`,
  String.raw`(?:产品|商品|货品|本公司|公司|我司|我方|工厂|厂家)型号|(?:product|item|goods|our|company|factory)[\s_-]*model`,
  String.raw`sku|货号|编号|code|item[\s_-]*(?:no(?![a-z])|number|code|#)`,
  String.raw`(?:产品|商品|货品|本公司|公司|我司|工厂)货号|(?:产品|货品)(?:编号|编码|代码)|款号|(?:product|goods|article|art\.?|style|our)[\s_-]*(?:(?:item|part|ref\.?)[\s_-]*)?(?:no(?![a-z])|number|code(?![a-z])|sku|id(?![a-z]))`,
  // The machine a spare part fits, or a size, when the table also has a number for the product itself.
  String.raw`(?:机器|设备|整机)型号|(?:产品|商品)?规格[/／、&及与和]?型号|(?:machine|equipment)[\s_-]*model|spec(?:s|ifications?)?[\s_/&-]*model`,
  "item",
];
const OWN_MODEL = 1, OWN_CODE = 3;
/** A header that only starts like one of the names ("Model Photo", "型号系列"), and a column that counts the rows. */
const LOOSE = MODEL_NAMES.length, ROW_NUMBER = LOOSE + 1;
const MODEL_STARTS = MODEL_NAMES.map((names) => new RegExp(`^(?:${names})`, "i"));
/** What can follow and still leave the whole header a name: "No.", "Name", "规格", or the same in another language. */
const NAME_TAIL = new RegExp(String.raw`^(?:s(?![a-z]))?(?:[\s_.\-/／、&+:：及与和]*(?:规格|名称|编号|编码|代码|代号|#|(?:${MODEL_NAMES.slice(0, LOOSE - 1).join("|")}|no|numbers?|names?|codes?|id|spec(?:s|ifications?)?)(?![a-z])))*`, "i");
const NOT_A_MODEL = "(?:(?:qty|quantity|quantities|counts?|years?|price|lists?|compatib[a-z]*)(?![a-z])|个?数|总|年|单?价|表|清单|适用|兼容|配套|对应|参考)";
const OTHER_MEANING = new RegExp(String.raw`^[\s_.-]*(?:${NOT_A_MODEL}|[a-z]{0,4}-?\d{2,})|[(（]\s*${NOT_A_MODEL}\s*[)）]|[。！？!；:：]\s*\S`, "i");
/** "产品适用型号", "Product Motor Model": starts like a product name, but holds the model of something else. */
const MODEL_OF_PRODUCT = /^(?:产品|product)(?:(?!名|name|and(?![a-z]))[^/／、,，&+()（）及与和])*(?:型号|model)/i;

const headerText = (cell: string) => cell.replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, "");
const withoutBrackets = (text: string) => text.replace(/[(（][^()（）]*[)）]/g, " ").trim();
/** The place in MODEL_NAMES of a header that names the product's own model or item number, LOOSE, or -1. */
function modelRank(cell: string): number {
  const text = headerText(cell);
  const rank = MODEL_STARTS.findIndex((re) => re.test(text));
  if (rank < 0) return -1;
  const rest = text.replace(MODEL_STARTS[rank], "").replace(NAME_TAIL, "");
  if (OTHER_MEANING.test(rest)) return -1;
  if (/^[\s_.*:：-]*$/.test(withoutBrackets(rest).replace(NAME_TAIL, ""))) return rank;
  return internalWords(text) ? -1 : LOOSE; // "Item Cost"
}
const isName = (cell: string) => COL.name.test(cell) && !MODEL_STARTS.some((re) => re.test(headerText(cell))) && !MODEL_OF_PRODUCT.test(headerText(cell));

/** A label under the model cell means the sheet lists one product downwards ("型号 | K-200", then "价格 | 1180"). */
const FIELD_LABEL = /^(?:品名|名称|产品名称|(?:product\s*)?name|单价|价格|(?:unit\s*)?price|moq|起订量|交期|lead\s*time|规格|材质|尺寸|重量|功率|电压|颜色|品牌|数量|日期|客户|有效期|date|customer|power|voltage|material|size|weight|colou?r)\s*(?:[(（][^)）]*[)）])?\s*[:：]?$/i;
/** The first row with a proper model or item number header, else the first with a loose one, which may also be a title. */
function headerRow(rows: string[][]): number {
  const find = (worst: number) => rows.findIndex((r, i) => r.filter(Boolean).length >= 2 && r.some((c, col) => {
    const rank = modelRank(c);
    return rank >= 0 && rank <= worst && !FIELD_LABEL.test(rows[i + 1]?.[col] ?? "");
  }));
  const proper = find(LOOSE - 1);
  return proper >= 0 ? proper : find(LOOSE);
}

const firstValue = (rows: string[][], column: number) => rows.find((r) => r[column])?.[column] ?? "";

/**
 * The column with the model, and the item number column that stands in where a row has no model. "Item No." and "编号"
 * often only count the rows, so a column starting at 1 is used last.
 */
function modelColumns(header: string[], rows: string[][]): { model: number; code: number } {
  const isModel = (h: string) => /model|型号/i.test(headerText(h));
  const found = header.map((h, i) => ({ i, rank: modelRank(h), brackets: /[(（]/.test(h) })).filter((c) => c.rank >= 0);
  const plainModel = found.some((c) => c.rank === 0 && isModel(header[c.i]));
  const ranked = found.map((c) => (!plainModel && c.rank === 0 ? { ...c, rank: OWN_MODEL + 1 } : c))
    .map((c) => (c.rank > OWN_MODEL && /^0*1$/.test(firstValue(rows, c.i)) ? { ...c, rank: ROW_NUMBER } : c))
    .sort((a, b) => a.rank - b.rank || Number(a.brackets) - Number(b.brackets) || a.i - b.i);
  const code = ranked[0].rank <= OWN_MODEL ? ranked.find((c) => c.i !== ranked[0].i && c.rank <= OWN_CODE && !isModel(header[c.i])) : undefined;
  return { model: ranked[0].i, code: code?.i ?? -1 };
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

const TOTAL = /^(?:合计|总计|小计|共计|(?:sub|grand)?[\s-]*total)\s*(?:金额|数量|amount|qty|quantity|price)?\s*(?:[(（:：].*)?$/i;
const isTotal = (cell: string) => TOTAL.test(headerText(cell));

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

/**
 * The internal columns of a table, by place, with the names they are reported and kept under. A merged header holds its
 * text in its first cell only, so a column also belongs to the nearest text on its left in the row above the header
 * (unless that covers the model too: then it is the table's title) and, when the header has a second line, in the header.
 */
function internalColumns(rows: string[][], hi: number, isProduct: (column: number) => boolean, model: number): Map<number, string> {
  const header = rows[hi], above = rows[hi - 1] ?? [], next = rows[hi + 1] ?? [];
  const below = next.some((c, i) => c && isProduct(i)) ? [] : next;
  const start = (row: string[], i: number) => { while (i > 0 && !row[i]) i--; return i; };
  const found = new Map<number, string>();
  for (let i = 0; i < Math.max(header.length, below.length); i++) {
    if (isProduct(i)) continue;
    const under = below[i] && !/\d/.test(below[i]) ? below[i] : "";
    const own = header[i] || (under && header[start(header, i)]) || "";
    if (!own) continue;
    const from = start(above, i);
    const group = above[from] && !(from <= model && start(above, model) === from) ? above[from].replace(/\d[\d.,]*/g, "") : "";
    const names = [own, under].filter(Boolean);
    if (isInternalName(names.join(" "))) found.set(i, cleanText(names.join(" / ")));
    else if (group && isInternalName([group, ...names].join(" "))) found.set(i, cleanText([group, ...names].join(" / ")));
  }
  return found;
}

export const cardsFromTables = (pages: PageText[]): ExtractedCardT[] => readTables(pages, []).cards;

/** The cards of a file's tables. An internal column is left out unless `kept` names it; then it is a spec, whatever else its header says. */
function readTables(pages: PageText[], kept: string[]): Extraction {
  const out: ExtractedCardT[] = [];
  const skipped: string[] = [];
  const codes = new Map<string, Set<string>>();
  for (const p of pages) {
    const rows = tableRows(p.text);
    const hi = headerRow(rows);
    if (hi < 0) continue;
    const header = rows[hi];
    const body = rows.slice(hi + 1);
    const { model: iModel, code: iCode } = modelColumns(header, body);
    const internal = internalColumns(rows, hi, (i) => i === iModel || i === iCode, iModel);
    const open = header.map((h, i) => (internal.has(i) ? "" : h));
    const asked = [...internal].filter(([, name]) => kept.includes(name));
    const before = out.length;
    const idx = (re: RegExp) => open.findIndex((h, i) => i !== iModel && re.test(h));
    const iName = nameColumn(open, body, iModel), iPrice = idx(COL.price), iMoq = idx(COL.moq), iLead = idx(COL.lead), iCerts = idx(COL.certs), iPack = idx(COL.packing), iCat = idx(COL.category);
    const known = new Set([iModel, iName, iPrice, iMoq, iLead, iCerts, iPack, iCat].filter((i) => i >= 0));
    for (const row of body) {
      const code = row[iCode] ?? "";
      // A row with its own model is a product whatever its other cells say: TOTAL is also a brand.
      const model = row[iModel] || (row.filter(Boolean).length >= 2 && !isTotal(row[iName] ?? "") ? code : "");
      if (!model || isTotal(model)) continue;
      // One model sold under several item numbers is several products. Any other repeat is the same product again.
      const seen = codes.get(model.toLowerCase());
      if (seen && (!code || seen.has("") || seen.has(code))) continue;
      codes.set(model.toLowerCase(), new Set([...(seen ?? []), code]));
      const src = { page: p.page, quote: row.filter((c, i) => c && open[i]).join(" | ").slice(0, 120) };
      const specs = open.map((h, i) => ({ h, i })).filter(({ h, i }) => h && !known.has(i) && row[i]).map(({ h, i }) => ({ key: h, value: row[i], source: src }));
      for (const [i, name] of asked) if (row[i]) specs.push({ key: name, value: row[i], source: { page: p.page, quote: `${model} | ${row[i]}`.slice(0, 120) } });
      out.push({
        model, name: iName >= 0 && row[iName] ? row[iName] : model, category: iCat >= 0 ? row[iCat] || null : null, description: null, specs,
        priceRange: iPrice >= 0 && row[iPrice] ? { value: priceText(row[iPrice], header[iPrice]), source: src } : null,
        moq: iMoq >= 0 && row[iMoq] ? { value: row[iMoq], source: src } : null,
        certs: iCerts >= 0 && row[iCerts] ? { value: row[iCerts].split(/[,，;/、]/).map((s) => s.trim()).filter(Boolean), source: src } : null,
        leadTime: iLead >= 0 && row[iLead] ? { value: row[iLead], source: src } : null,
        packing: iPack >= 0 && row[iPack] ? { value: row[iPack], source: src } : null,
      });
    }
    if (out.length > before) skipped.push(...[...internal.values()].filter((name) => !kept.includes(name)));
  }
  return { cards: out, skipped: unique(skipped) };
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
