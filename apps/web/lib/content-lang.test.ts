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
