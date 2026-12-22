// Which numbers may count up from 0 when their section scrolls into view.
import { formatValue, isYear, type DeckValue } from "./data";

/** Terms of an offer. They win over everything below: "price increase 5%" and "minimum team size 30 people" stay still. */
const OFFER = /价|费率|服务费|手续费|折扣|优惠|起[订定批售]|订购量|最[低少小]|\b(?:pric(?:e|es|ing)|moq|min|minimum|fees?|discounts?|off)\b/i;

/** What follows the number, when that alone says it counts something other than money or goods. */
const UNIT = new RegExp(`^(?:${[
  "[%％‰].*", "个?百分点", "percent(?:age points?)?", "倍", "[x×]", "times",
  "[人名位家单笔]", "[个名位家]?(?:员工|职工|工人|工程师|客户|国家|国家和地区)",
  "people|persons?|employees|staff|workers|engineers|customers|clients|countries|markets|orders",
  "[天年周]|个?工作日|个月|小时|分钟", "(?:(?:working|business|calendar) )?(?:day|week|month|year|hour|minute)s?",
].join("|")})$`, "i");

/** Totals of a company, known by name. These may be money: "7月收入 420万元". */
const COMPANY_TOTAL = /收入|营收|营业额|销售额|产值|\b(?:revenue|turnover|annual sales)\b/i;
/** Other company figures, known by name. An amount of money under such a name ("cost per employee") does not count as one. */
const COMPANY_FIGURE = /员工|职工|人数|增长|增速|同比|环比|产能|产量|销量|面积|\b(?:employees|staff|headcount|workforce|team size|growth|capacity|output|sales volume|floor area)\b/i;

const MONEY = /\p{Sc}|[元圆]|人民币|美金|\b(?:usd|eur|gbp|cny|rmb|jpy|hkd|aud|cad|chf|inr|euros?|dollars?|pounds?|yuan)\b/iu;

/** "annual_sales" and "priceRange" as words. */
const words = (id: string) => id.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_.:-]+/g, " ");

/**
 * Whether a value may count up. While it counts, a reader sees and can screenshot wrong figures, so only a number that is
 * clearly neither a price nor an order quantity does. Everything else stays still: prices, MOQs, a bare "1,000 pcs",
 * years, ranges, and whatever these lists do not recognise, such as a label in a language they do not cover.
 */
export function countsUp(v: DeckValue): boolean {
  const shown = formatValue(v);
  const parts = shown.match(/^(\D*?)(-?\d[\d,]*(?:\.\d+)?)([\s\S]*)$/);
  if (!parts) return false;
  const [, before, digits, after] = parts;
  // a second number makes it a range or a date; the 2 of "m2" belongs to the unit
  if (/(?<!\p{L})\d/u.test(after)) return false;
  const unit = after.trim();
  if (isYear(Number(digits.replace(/,/g, "")), unit)) return false;
  // a product card's field names what the number is, whatever label the AI gave it: priceRange, moq, "spec:单价"
  const name = [v.label, words(v.key), v.source?.kind === "card" ? words(v.source.field) : ""].join(" ");
  if (OFFER.test(`${name} ${shown}`)) return false;
  if (COMPANY_TOTAL.test(name)) return true;
  if (MONEY.test(shown)) return false;
  return (/^[+约近]?$/.test(before.trim()) && UNIT.test(unit)) || COMPANY_FIGURE.test(name);
}
