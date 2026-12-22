// Which reviewed cards a request is about, by the words they share. Pure, no DB.
import { cardFacts, cardLine, NO_CARDS, type CardSelection, type KnowledgeCard } from "./cards";

export const MAX_CARDS = 40;
export const MAX_CARD_CHARS = 24_000;

export type CardRequest = {
  /** The instruction of this turn. */
  message: string;
  /** What the turn builds on: the page, earlier messages, the text of attached files. */
  context: string;
  /** Cards the page's numbers already cite. */
  cited: string[];
};

// Words that ask for the company's products in general, so that every card is of interest.
const PRODUCTS = /产品|商品|型号|货品|目录|报价|价格|价目|参数|规格|起订|交期|\bmoq\b|\b(?:produ[ck]t|produit|produto|catalog|quot(?:e|ation)|pric(?:e|ing)|offer|sku|spec(?:s|ification)|angebot|preis|precio|prix)/i;
const STOP = new Set(["the", "and", "for", "with", "our", "your", "this", "that", "from", "are", "is", "to", "of", "in", "on", "an", "it", "as", "at", "by", "or", "we", "us", "be", "all",
  "产品", "公司", "我们", "你们", "客户", "一个", "一份", "一页", "可以", "使用", "进行", "以及", "页面", "介绍", "内容", "这个"]);

const lower = (s: string) => s.normalize("NFKC").toLowerCase();

/** Latin runs of two or more characters, digits in them included, and every two neighbouring Chinese characters. */
function words(text: string): Set<string> {
  const out = new Set<string>();
  for (const run of lower(text).match(/[\p{Script=Latin}\d]+|\p{Script=Han}+/gu) ?? []) {
    if (/^\p{Script=Han}/u.test(run)) for (let i = 0; i + 2 <= run.length; i++) out.add(run.slice(i, i + 2));
    else if (run.length > 1 && !/^\d+$/.test(run)) out.add(run);
  }
  for (const w of STOP) out.delete(w);
  return out;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Finds a model number however it is spaced or hyphenated ("K-200", "k200"), but not inside a longer one ("K2000"). */
function modelPattern(model: string): RegExp | null {
  const parts = lower(model).match(/[a-z]+|\d+|[^\sa-z\d\-_/.]+/g) ?? [];
  if (parts.join("").length < 2) return null;
  return new RegExp(`(?<![a-z\\d])${parts.map(escape).join("[\\s\\-_/.]*")}(?![a-z\\d])`);
}

/** The letters of each series the text names: "K 系列", "KD-Series". */
const seriesIn = (text: string) => [...text.matchAll(/(?<![a-z\d])([a-z]{1,4})[\s-]*(?:系列|series)/g)].map((m) => m[1]);

/**
 * The cards to show the model, best match first. A card named by model or series comes first, then one the page or its
 * material already mentions, then ones sharing words with the instruction, a rare word counting more than a common
 * one. A request about products in general takes the remaining cards too, unless it names the ones it wants. A request
 * that has nothing to do with any card gets none.
 */
export function selectCards(all: KnowledgeCard[], request: CardRequest): CardSelection {
  if (!all.length) return NO_CARDS;
  const message = lower(request.message);
  const context = lower(request.context);
  const series = seriesIn(message);
  const cited = new Set(request.cited);
  const cards = all.map((card) => {
    const model = modelPattern(card.model);
    const letters = lower(card.model).match(/^[a-z]+/)?.[0];
    return {
      card,
      named: !!model?.test(message) || (!!letters && series.includes(letters)),
      mentioned: cited.has(card.id) || !!model?.test(context),
      title: words(`${card.model} ${card.name} ${card.category ?? ""}`),
      words: words([card.model, card.category ?? "", ...Object.keys(card.specs), ...cardFacts(card).map((f) => f.text)].join("\n")),
    };
  });

  const asked = [...words(request.message)].map((word) => {
    const found = cards.filter((c) => c.words.has(word)).length;
    return { word, weight: found ? Math.log(1 + all.length / found) : 0 };
  });
  const general = PRODUCTS.test(message) && !cards.some((c) => c.named);
  const ranked = cards
    .map((c) => ({ ...c, shared: asked.reduce((n, a) => n + (c.words.has(a.word) ? a.weight * (c.title.has(a.word) ? 3 : 1) : 0), 0) }))
    .filter((c) => c.named || c.mentioned || c.shared > 0 || general)
    .sort((a, b) => Number(b.named) - Number(a.named) || Number(b.mentioned) - Number(a.mentioned) || b.shared - a.shared);

  const picked: KnowledgeCard[] = [];
  let room = MAX_CARD_CHARS;
  for (const { card } of ranked) {
    const size = cardLine(card).length + 1;
    if (picked.length === MAX_CARDS || size > room) continue;
    picked.push(card);
    room -= size;
  }
  return { cards: picked, omitted: ranked.length - picked.length };
}
