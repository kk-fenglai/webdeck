// The header row of a table: which row it is, what its columns are, and which of them hold what the company keeps to
// itself. Shared by the product cards (lib/ai/extract.ts) and by files sent to the AI as they are (lib/slides/withheld.ts). Pure, no DB.
import { cleanText } from "@/lib/i18n/errors";
import { internalWords, isInternalName } from "./internal";

export const COL = {
  name: /^(name|product|description|品名|名称|产品|desc)/i,
  price: /(price|单价|价格|fob|cif|exw|(?<![a-z])(?:cfr|cnf|c&f)(?![a-z])|cost (?:and|&) freight|成本加(?:保险费?)?加?运费|usd|eur|rmb|\$)/i,
  moq: /(moq|起订|最小订购|min.*order)/i,
  lead: /(lead\s*time|delivery|交期|交货|days)/i,
  certs: /(cert|认证|标准|standard)/i,
  packing: /(pack|包装|carton|ctn|箱)/i,
  category: /(category|类别|系列|series|type)/i,
};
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

export const headerText = (cell: string) => cell.replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, "");
export const withoutBrackets = (text: string) => text.replace(/[(（][^()（）]*[)）]/g, " ").trim();
/** The place in MODEL_NAMES of a header that names the product's own model or item number, LOOSE, or -1. */
export function modelRank(cell: string): number {
  const text = headerText(cell);
  const rank = MODEL_STARTS.findIndex((re) => re.test(text));
  if (rank < 0) return -1;
  const rest = text.replace(MODEL_STARTS[rank], "").replace(NAME_TAIL, "");
  if (OTHER_MEANING.test(rest)) return -1;
  if (/^[\s_.*:：-]*$/.test(withoutBrackets(rest).replace(NAME_TAIL, ""))) return rank;
  return internalWords(text) ? -1 : LOOSE; // "Item Cost"
}
export const isName = (cell: string) => COL.name.test(cell) && !MODEL_STARTS.some((re) => re.test(headerText(cell))) && !MODEL_OF_PRODUCT.test(headerText(cell));

/** A label under the model cell means the sheet lists one product downwards ("型号 | K-200", then "价格 | 1180"). */
export const FIELD_LABEL = /^(?:品名|名称|产品名称|(?:product\s*)?name|单价|价格|(?:unit\s*)?price|moq|起订量|交期|lead\s*time|规格|材质|尺寸|重量|功率|电压|颜色|品牌|数量|日期|客户|有效期|date|customer|power|voltage|material|size|weight|colou?r)\s*(?:[(（][^)）]*[)）])?\s*[:：]?$/i;
/** The first row with a proper model or item number header, else the first with a loose one, which may also be a title. */
export function headerRow(rows: string[][]): number {
  const find = (worst: number) => rows.findIndex((r, i) => r.filter(Boolean).length >= 2 && r.some((c, col) => {
    const rank = modelRank(c);
    return rank >= 0 && rank <= worst && !FIELD_LABEL.test(rows[i + 1]?.[col] ?? "");
  }));
  const proper = find(LOOSE - 1);
  return proper >= 0 ? proper : find(LOOSE);
}

export const firstValue = (rows: string[][], column: number) => rows.find((r) => r[column])?.[column] ?? "";

/**
 * The column with the model, and the item number column that stands in where a row has no model. "Item No." and "编号"
 * often only count the rows, so a column starting at 1 is used last.
 */
export function modelColumns(header: string[], rows: string[][]): { model: number; code: number } {
  const isModel = (h: string) => /model|型号/i.test(headerText(h));
  const found = header.map((h, i) => ({ i, rank: modelRank(h), brackets: /[(（]/.test(h) })).filter((c) => c.rank >= 0);
  const plainModel = found.some((c) => c.rank === 0 && isModel(header[c.i]));
  const ranked = found.map((c) => (!plainModel && c.rank === 0 ? { ...c, rank: OWN_MODEL + 1 } : c))
    .map((c) => (c.rank > OWN_MODEL && /^0*1$/.test(firstValue(rows, c.i)) ? { ...c, rank: ROW_NUMBER } : c))
    .sort((a, b) => a.rank - b.rank || Number(a.brackets) - Number(b.brackets) || a.i - b.i);
  const code = ranked[0].rank <= OWN_MODEL ? ranked.find((c) => c.i !== ranked[0].i && c.rank <= OWN_CODE && !isModel(header[c.i])) : undefined;
  return { model: ranked[0].i, code: code?.i ?? -1 };
}

/**
 * The internal columns of a table, by place, with the names they are reported and kept under. A merged header holds its
 * text in its first cell only, so a column also belongs to the nearest text on its left in the row above the header
 * (unless that covers the model too: then it is the table's title) and, when the header has a second line, in the header.
 */
export function internalColumns(rows: string[][], hi: number, isProduct: (column: number) => boolean, model: number): Map<number, string> {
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
