import "./connector/test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { visitAlert } from "./notify";

process.env.NEXT_PUBLIC_APP_URL = "https://app.test";

const visit = { country: "DE", city: "Berlin", device: "iPhone", source: "direct" };
const visitor = { email: null };

test("a free page's alert speaks of a page and links to the page's analytics through sign-in", () => {
  const a = visitAlert({ kind: "first_open", deck: { id: "pg-1", kind: "page", title: "新品发布", customerName: null }, visit, visitor, number: 1 });
  assert.equal(a.headline, "有人首次打开了你的页面");
  assert.equal(a.lines[0], "页面：新品发布");
  assert.equal(a.link, "https://app.test/login?next=%2Fpages%2Fpg-1%3Ftab%3Danalytics");
  assert.equal(a.linkLabel, "查看阅读情况");
  assert.equal(visitAlert({ kind: "repeat_open", deck: { id: "pg-1", kind: "page", title: "x", customerName: null }, visit, visitor, number: 1 }).headline, "有人再次打开了你的页面");
});

test("a slides alert names the customer when there is one and links to the slides' analytics through sign-in", () => {
  const a = visitAlert({ kind: "first_open", deck: { id: "d-1", kind: "slides", title: "报价", customerName: "Müller" }, visit, visitor: { email: "m@example.com" }, number: 3 });
  assert.equal(a.headline, "Müller 首次打开了你的幻灯片");
  assert.deepEqual(a.lines, ["幻灯片：报价", "地点：德国 · Berlin", "设备：iPhone · 来自 直接打开", "邮箱：m@example.com", "这是该设备第 3 次打开"]);
  assert.equal(a.link, "https://app.test/login?next=%2Fslides%2Fd-1%3Ftab%3Danalytics");
  assert.equal(a.linkLabel, "查看每页停留");
  assert.equal(visitAlert({ kind: "first_open", deck: { id: "d-2", kind: "slides", title: "周报", customerName: null }, visit, visitor, number: 1 }).headline, "有人首次打开了你的幻灯片");
});
