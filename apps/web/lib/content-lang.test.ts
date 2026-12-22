import test from "node:test";
import assert from "node:assert/strict";
import { contentLang, firstLang, htmlLang, langCode, pageText, slidesText } from "./content-lang";

const COMPANY = "杭州暖途户外用品有限公司";
const EN = `<!-- .class: cover -->
# Trail500 vacuum bottle for your stores

${COMPANY}

---

## Established in {{v:founded}}, made by ${COMPANY}

- We ship to Germany and France
- Payment: 30% deposit, balance against the bill of lading
- Logo fee: [[待补充：Logo 费用]]

???
先讲工厂，再讲价格，客户最关心交期和认证，记得提一下去年的展会。`;
const ZH = `# Trail500 保温杯报价方案

---

## 起订量 {{v:moq}}，付款方式为三成定金

- 材质：SUS304 Stainless Steel，型号 Office350、Trail500
- 认证：FDA、LFGB、BPA free
- 交期：收到定金后四十五天，走海运到汉堡港`;
const DE = "# Trinkflaschen für Ihre Filialen\n\n- Lieferung nach Hamburg in 45 Tagen\n- Die Flasche ist aus Edelstahl und hält 12 Stunden warm\n- Zahlung mit 30 % Anzahlung";
const FR = "# Gourdes isothermes pour vos magasins\n\n- La livraison est faite en 45 jours\n- Nous fabriquons dans notre usine et avec votre logo";
const slides = (md: string, current: string) => contentLang(slidesText(md), current);

test("a language code is stored one way, however it is written", () => {
  for (const [raw, code] of [["en", "en"], ["en-US", "en"], ["EN_gb", "en"], [" de ", "de"], ["zh", "zh-CN"], ["zh-cn", "zh-CN"], ["ZH_TW", "zh-CN"], ["zh-Hans-CN", "zh-CN"], ["pt-BR", "pt"], ["it", "it"], ["el", "el"]]) assert.equal(langCode(raw), code, raw);
  for (const raw of [undefined, null, 7, "", "English", "中文", "en, de", "xx", "und", "mul", "<en>", "the language"]) assert.equal(langCode(raw), null, String(raw));
});
test("a document names its language on <html>", () => {
  assert.equal(htmlLang('<!DOCTYPE html>\n<html lang="zh-CN" data-theme="vault">'), "zh-CN");
  assert.equal(htmlLang("<html class=x lang=en-US>"), "en");
  for (const html of ["<html>", '<html data-lang="de">', '<html lang="">', '<html lang="English">', '<html><p lang="de">']) assert.equal(htmlLang(html), null, html);
});
test("a page recorded as Chinese that has no Chinese left is what it is written in, its company name and speaker notes aside", () => {
  assert.equal(slides(EN, "zh-CN"), "en");
  assert.equal(slides(DE, "zh-CN"), "de");
  assert.equal(slides(FR, "zh-CN"), "fr");
  assert.equal(contentLang("Botellas para sus tiendas. El pago es con depósito y los precios son por unidad del catálogo", "zh-CN"), "es");
  assert.equal(contentLang("Термосы для ваших магазинов, доставка за сорок пять дней", "zh-CN"), "ru");
  assert.equal(contentLang("زجاجات لمتاجركم مع التسليم خلال خمسة وأربعين يوما", "zh-CN"), "ar");
  assert.equal(contentLang("매장을 위한 보온병 제안서입니다", "zh-CN"), "ko");
  assert.equal(contentLang("Trail500 Capacity Weight Material Warranty", "zh-CN"), "en");
});
test("a page recorded as English that has no English left is what it is written in", () => {
  assert.equal(contentLang("门店保温杯方案，三成定金，四十五天交货", "en"), "zh-CN");
  assert.equal(contentLang("店舗向けの保温ボトルのご提案です。納期は45日です。", "en"), "ja");
});
test("a page that says too little, or in a script nothing here reads, keeps its language", () => {
  for (const current of ["zh-CN", "en", "de"]) for (const md of ["", "# Trail500", "{{chart:sales}}"]) assert.equal(slides(md, current), current);
  assert.equal(contentLang("Θερμός για τα καταστήματά σας 食品级不锈钢内胆", "el"), "el");
});

// Chinese quotes whose specifications are in English, and English or German ones with Chinese in them
const QUOTE = `# Trail500 报价

| 项目 | 规格 |
|---|---|
| Material | SUS304 Stainless Steel |
| Capacity | 500 ml |
| Lid | PP lid, silicone seal ring |
| Certificates | FDA, LFGB, BPA free |
| Payment | T/T 30% deposit, 70% before shipment |

以上价格含税，有效期三十天。`;
const LONG_ROWS = Array.from({ length: 20 }, (_, i) => `| Option ${"abcdefghijklmnopqrst"[i]} | Suitable for the trail and the office, with a lid of your choice |`).join("\n");
const CHINESE: Record<string, string> = {
  "a quote with an English table": QUOTE,
  "a quote with a long English table full of sentences": `# 保温杯报价\n\n| 型号 | 说明 |\n|---|---|\n${LONG_ROWS}\n\n以上价格含税，有效期三十天。`,
  "a quote with its specifications as English bullets": "# Trail500 报价\n\n- Material: SUS304 Stainless Steel\n- Lid: PP lid, silicone seal ring\n- Certificates: FDA, LFGB, BPA free\n- Packing: white box, master carton\n\n以上价格含税，有效期三十天，付款方式为三成定金，发货前付清尾款。",
  "a quote that cites an English payment term": "# 保温杯报价\n\n- 单价含税，有效期三十天\n- 三成定金，发货前付清尾款\n- 交期四十五天，海运到汉堡港\n- Payment by T/T, balance against the copy of the bill of lading",
  "a department report full of English product terms": "# 第三季度销售汇报\n\n---\n\n## Trail500 卖得最好\n\n- Amazon Best Seller, Prime Day Deal, Lightning Deal\n- 德国站的退货率降了一半\n\n---\n\n## 下季度计划\n\n- 上线 Office350 Travel Mug Gift Set\n- 和 Müller Outdoor GmbH 续约",
};
const FOREIGN: Record<string, [string, string]> = {
  "an English proposal with a Chinese specification table": ["en", "# Vacuum bottles for your stores\n\n| 项目 | 规格 |\n|---|---|\n| 材质 | 食品级三零四不锈钢内胆，外壳喷塑 |\n| 容量 | 五百毫升，可定制其他容量 |\n| 杯盖 | 食品级聚丙烯杯盖，硅胶密封圈 |\n| 包装 | 白盒包装，外箱五层瓦楞纸 |\n\nWe ship from Ningbo to the port of Hamburg in 45 days."],
  "an English proposal with a Chinese address": ["en", `# Vacuum bottles for your stores\n\nVisit us at the factory in Hangzhou.\n\n${COMPANY}\n浙江省杭州市余杭区文一西路 1218 号 3 幢 501 室`],
  "an English proposal with Chinese specification bullets": ["en", "# Vacuum bottles for your stores\n\n- We ship to Germany and France from our own factory\n- The price is valid for 30 days\n- 材质：食品级不锈钢\n- 杯盖：聚丙烯，硅胶密封圈\n- 包装：白盒，外箱"],
  "a German proposal with an English table and a Chinese company name": ["de", `# Isolierflaschen für Ihre Filialen\n\n${COMPANY}\n\n| Item | Value |\n|---|---|\n| Material | Stainless steel for food |\n| Warranty | 2 years from the date of delivery |\n\nDie Lieferung nach Hamburg dauert 45 Tage und ist im Preis enthalten.\n\nWir fertigen mit Ihrem Logo.`],
};
const PRAISE = {
  en: "The bottles are of excellent quality and the delivery was on time.\nWe are happy to work with you and your team for the next season.",
  zh: "杯子的质量非常好，交货也很准时。\n我们很高兴和你们的团队继续合作，下一季还会追加订单，也会推荐给其他门店。",
  de: "Die Flaschen sind von sehr guter Qualität und die Lieferung war pünktlich. Wir freuen uns auf die nächste Saison mit Ihnen und werden sie nicht nur für die Filialen bestellen.",
};
const quoted = (text: string) => text.split("\n").map((l) => `> ${l}`).join("\n");
const KEPT: [string, string, string][] = [
  ...Object.entries(CHINESE).map(([name, md]): [string, string, string] => [name, "zh-CN", md]),
  ...Object.entries(FOREIGN).map(([name, [lang, md]]): [string, string, string] => [name, lang, md]),
  ["a Chinese page full of English model numbers and terms", "zh-CN", ZH],
  ["a Chinese page that quotes an English customer", "zh-CN", `# 客户反馈\n\n${quoted(PRAISE.en)}\n\n这位客户已经连续三年下单。`],
  ["an English page that quotes a Chinese customer", "en", `# What our buyers say\n\n${quoted(PRAISE.zh)}\n\nThis buyer is with us for the third year.`],
  ["an English page that quotes a German customer", "en", `# What our buyers say\n\n> ${PRAISE.de}\n\nThis buyer is with us for the third year.`],
  ["a page of little but quotations", "zh-CN", `# 德国客户怎么评价我们\n\n${quoted(PRAISE.en)}`],
  ["a page half in each language", "en", "# Vacuum bottles for your stores 门店保温杯方案\n\n- Delivery in 45 days 四十五天交货"],
];
for (const [name, lang, md] of KEPT) test(`${name} keeps its language`, () => assert.equal(slides(md, lang), lang));
test("a page of nothing but a quotation takes the quotation's language", () => assert.equal(slides(`# 评价\n\n${quoted(PRAISE.en)}`, "zh-CN"), "en"));

test("a free page is read by its text and its quotations, not its markup, styles or scripts", () => {
  const html = (body: string) => `<!DOCTYPE html><html><head><title>x</title><style>.the{font-family:and}</style></head><body><header class="with the and of">${body}</header><script>var the="and for you with the";</script></body></html>`;
  assert.equal(contentLang(pageText(html("<h1>暖途保温杯</h1><p>给德国客户的产品介绍</p>")), "en"), "zh-CN");
  assert.equal(contentLang(pageText(html(`<h1>Bottles for your stores</h1><p>Made by ${COMPANY} in the city of Hangzhou</p>`)), "zh-CN"), "en");
  assert.equal(contentLang(pageText(html(`<h1>客户反馈</h1><blockquote>${PRAISE.en}</blockquote><p>连续三年下单</p>`)), "zh-CN"), "zh-CN");
  assert.equal(contentLang(pageText(html(`<h1>What our buyers say</h1><blockquote>${PRAISE.zh}</blockquote>`)), "en"), "en");
});
test("a new page nobody named the language of starts from what it says, then from its title", () => {
  assert.equal(firstLang(slidesText(EN), "报价"), "en");
  assert.equal(firstLang(slidesText(ZH), "Trail500"), "zh-CN");
  assert.equal(firstLang(slidesText(DE), "Trail500"), "de");
  assert.equal(firstLang("{{chart:a}}", "第三季度报价"), "zh-CN");
  assert.equal(firstLang("", "Trail500"), "en");
});
