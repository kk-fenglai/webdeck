import test from "node:test";
import assert from "node:assert/strict";
import { contentLang, htmlLang, pageText, slidesText } from "./content-lang";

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

test("an English page asked for in Chinese is English, its Chinese company name and speaker notes aside", () => {
  assert.equal(slides(EN, "zh-CN"), "en");
});
test("a Chinese page full of English model numbers and terms is Chinese", () => {
  for (const current of ["zh-CN", "en"]) assert.equal(slides(ZH, current), "zh-CN", current);
});
test("German, French and other languages are told apart, whatever the page was started in", () => {
  for (const current of ["zh-CN", "en"]) {
    assert.equal(slides(DE, current), "de", current);
    assert.equal(slides(FR, current), "fr", current);
    assert.equal(contentLang("Botellas para sus tiendas. El pago es con depósito y los precios son por unidad del catálogo", current), "es", current);
    assert.equal(contentLang("Garrafas para as suas lojas. O pagamento não é feito em dólares, mas os preços são por unidade", current), "pt", current);
    assert.equal(contentLang("Borracce per i vostri negozi. Il pagamento è con acconto e gli ordini sono spediti dalla fabbrica della nostra sede", current), "it", current);
    assert.equal(contentLang("Термосы для ваших магазинов, доставка за сорок пять дней", current), "ru", current);
    assert.equal(contentLang("زجاجات لمتاجركم مع التسليم خلال خمسة وأربعين يوما", current), "ar", current);
    assert.equal(contentLang("店舗向けの保温ボトルのご提案です。納期は45日です。", current), "ja", current);
    assert.equal(contentLang("매장을 위한 보온병 제안서입니다", current), "ko", current);
  }
});
test("a page in Latin letters whose language is unknown is not left as Chinese", () => {
  assert.equal(contentLang("Trail500 Capacity Weight Material Warranty", "zh-CN"), "en");
});
test("a small edit does not change the language, and neither does a page that says too little", () => {
  assert.equal(slides(EN.replace("Payment:", "付款 Payment:"), "en"), "en");
  assert.equal(slides(`${ZH}\n- Delivery to the port of Hamburg`, "zh-CN"), "zh-CN");
  assert.equal(slides(`${DE}\n- Made for the trail and the office`, "de"), "de");
  for (const current of ["zh-CN", "en", "de"]) for (const md of ["", "# Trail500", "{{chart:sales}}"]) assert.equal(slides(md, current), current);
});
test("a page half in each language keeps the one it has", () => {
  const both = "# Vacuum bottles for your stores 门店保温杯方案\n\n- Delivery in 45 days 四十五天交货\n- Deposit 30% 三成定金";
  for (const current of ["zh-CN", "en"]) assert.equal(slides(both, current), current);
});
test("a translated page changes language", () => {
  assert.equal(slides(ZH, "en"), "zh-CN");
  assert.equal(slides(EN, "de"), "en");
  assert.equal(slides(DE, "en"), "de");
});
test("a free page is read by its text, not its markup, styles or scripts", () => {
  const html = (body: string) => `<!DOCTYPE html><html><head><title>x</title><style>.the{font-family:and}</style></head><body><header class="with the and of">${body}</header><script>var the="and for you with the";</script></body></html>`;
  assert.equal(contentLang(pageText(html("<h1>暖途保温杯</h1><p>给德国客户的产品介绍</p>")), "en"), "zh-CN");
  assert.equal(contentLang(pageText(html(`<h1>Bottles for your stores</h1><p>Made by ${COMPANY} in the city of Hangzhou</p>`)), "zh-CN"), "en");
});
test("the stored page names the language it was published in", () => {
  assert.equal(htmlLang('<!DOCTYPE html>\n<html lang="zh-CN" data-theme="vault">', "en"), "zh-CN");
  assert.equal(htmlLang("<html>", "en"), "en");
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
for (const [name, md] of Object.entries(CHINESE)) test(`${name} is Chinese, also after it was taken for English`, () => {
  for (const current of ["zh-CN", "en"]) assert.equal(slides(md, current), "zh-CN", current);
});
for (const [name, [lang, md]] of Object.entries(FOREIGN)) test(`${name} is not Chinese, also after it was taken for Chinese`, () => {
  for (const current of [lang, "zh-CN"]) assert.equal(slides(md, current), lang, current);
});
test("a free page's tables are told from its text", () => {
  const cells = (row: string) => row.split("|").slice(1, -1).map((c) => `<td><p>${c}</p></td>`).join("\n");
  const html = `<html><body><h1>保温杯报价</h1><table>${LONG_ROWS.split("\n").map((r) => `<tr>\n${cells(r)}\n</tr>`).join("")}</table><p>以上价格含税，有效期三十天。</p></body></html>`;
  for (const current of ["zh-CN", "en"]) assert.equal(contentLang(pageText(html), current), "zh-CN", current);
});
