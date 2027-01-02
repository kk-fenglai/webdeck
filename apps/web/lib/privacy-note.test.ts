import { test } from "node:test";
import assert from "node:assert/strict";
import { trackerScript } from "@webdeck/deck";
import { injectBodyEnd, frameWrapper, pageDocument } from "@/lib/pages/frame";
import { pagePrivacyNote, privacyText, slidesPrivacyNote } from "./privacy-note";

const slides = (lang: string, email = false) => privacyText({ kind: "slides", lang, email });

test("the note follows the page's language: Chinese, English, and English for every other language", () => {
  for (const lang of ["zh-CN", "zh"]) assert.match(slides(lang), /^本页会记录您的访问/);
  assert.match(slides("en"), /^This page records your visit/);
  for (const lang of ["de", "ar", "ja"]) assert.equal(slides(lang), slides("en"));
  assert.match(slidesPrivacyNote({ lang: "ar", email: false }), /lang="en" dir="ltr"/, "the English text keeps its direction on a right-to-left page");
  assert.match(slidesPrivacyNote({ lang: "zh-CN", email: false }), /lang="zh-CN"/);
});

test("slides name every kind of thing that is recorded", () => {
  for (const word of ["时间和次数", "国家和城市", "设备和浏览器", "语言", "来源", "停留", "位置", "点击", "编号"]) assert.ok(slides("zh-CN").includes(word), word);
  for (const word of ["when and how often", "country and city", "device", "browser", "language", "how you got here", "time per section", "scroll", "click", "ID"]) assert.ok(slides("en").includes(word), word);
});

test("an email is mentioned only where the link asked for one", () => {
  for (const kind of ["slides", "page"] as const) for (const [lang, word] of [["zh-CN", "邮箱"], ["en", "email"]]) {
    assert.ok(privacyText({ kind, lang, email: true }).includes(word));
    assert.ok(!privacyText({ kind, lang, email: false }).includes(word));
  }
});

test("a free page mentions answers only when it asks questions, and never clicks", () => {
  for (const [lang, answers, click] of [["zh-CN", "姓名", "点击"], ["en", "your name", "click"]]) {
    const plain = privacyText({ kind: "page", lang, email: false });
    const asking = privacyText({ kind: "page", lang, email: false, questions: true });
    assert.ok(!plain.includes(answers) && !plain.includes("IP"));
    assert.ok(asking.includes(answers) && asking.includes("IP"));
    assert.ok(!asking.includes(click));
  }
});

test("a free page says that it keeps something in the browser only when it does", () => {
  for (const [lang, words] of [["zh-CN", "不会发送给我们"], ["en", "not sent to us"]]) {
    assert.ok(privacyText({ kind: "page", lang, email: false, keeps: true }).includes(words));
    assert.ok(!privacyText({ kind: "page", lang, email: false }).includes(words));
  }
});

test("a deck stored before the note gets it at the end of its body, whatever the deck and the tracker contain", () => {
  const stored = "<!DOCTYPE html><html lang=\"zh-CN\"><body>\n<main class=\"wd-deck\"><section class=\"slide\"><p>$& $' $` $1 &lt;/body&gt; </body> 报价</p></section></main>\n<script>1</script>\n</body>\n</html>\n";
  const end = slidesPrivacyNote({ lang: "zh-CN", email: true }) + trackerScript({ endpoint: "/p/s/visit", version: 1, visit: "a$'b$&" });
  const out = injectBodyEnd(stored, end);
  const at = stored.lastIndexOf("</body>");
  assert.equal(out, stored.slice(0, at) + end + stored.slice(at));
  assert.equal(out.match(/id="wd-privacy"/g)?.length, 1);
});

test("a free page's note stands outside the frame, and the frame gives it room", () => {
  const note = pagePrivacyNote({ lang: "en", email: false });
  const out = frameWrapper({ title: "t", lang: "en", src: "https://app.test/doc", note });
  assert.match(out, /<body style="[^"]*display:flex;flex-direction:column">/);
  assert.match(out, /<iframe [^>]*style="flex:1;min-height:0;width:100%;border:0"><\/iframe><style>.*<\/style><div id="wd-privacy"/);
  assert.match(note, /flex:none/, "note takes its own flex strip outside the iframe");
  assert.doesNotMatch(frameWrapper({ title: "t", lang: "en", src: "https://app.test/doc" }), /wd-privacy/, "the studio preview has none");
  // Customer page body must stay untouched so flex/fullscreen/snap/fixed-footer/script-redrawn layouts never break
  const flexPage = `<!doctype html><html><body style="display:flex;align-items:center;justify-content:center"><div>card</div></body></html>`;
  const docOut = pageDocument(flexPage, () => null, { badges: false });
  assert.doesNotMatch(docOut, /wd-privacy/, "pageDocument does not inject privacy note into customer body");
});
