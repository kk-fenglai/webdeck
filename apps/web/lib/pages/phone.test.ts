import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { frameWrapper } from "./frame";
import * as phoneMod from "./phone";
const { ON_PHONE, isPhoneEnv } = phoneMod;

const chrome = (system: string, mobile = "") => `Mozilla/5.0 (${system}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0${mobile} Safari/537.36`;
const safari = (system: string) => `Mozilla/5.0 (${system}) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Safari/605.1.15`;
const ANDROID = "Linux; Android 10; K", LINUX = "X11; Linux x86_64", MAC = "Macintosh; Intel Mac OS X 10_15_7", FINGER = "coarse", MOUSE = "fine";
type Device = [name: string, userAgent: string, screen: [number, number], pointer: string];
const onPhone = ([, userAgent, [width, height], pointer]: Device) =>
  vm.runInNewContext(`${ON_PHONE};onPhone()`, { navigator: { userAgent }, screen: { width, height }, matchMedia: (q: string) => ({ matches: q === `(pointer: ${pointer})` }), Math });
const each = (want: boolean, devices: Device[]) => {
  for (const d of devices) {
    assert.equal(onPhone(d), want, `ON_PHONE: ${d[0]}`);
    assert.equal(isPhoneEnv({ userAgent: d[1], screenWidth: d[2][0], screenHeight: d[2][1], coarsePointer: d[3] === FINGER }), want, `isPhoneEnv: ${d[0]}`);
  }
};

// The names and sizes are what emulators said, or, where the name ends in *, what the source or the documents of the browser say.
test("phones, also those that ask for the desktop site", () => each(true, [
  ["iPhone", safari("iPhone; CPU iPhone OS 18_7 like Mac OS X"), [390, 844], FINGER],
  ["iPhone, desktop site *", safari(MAC), [440, 956], FINGER],
  ["Android phone", chrome(ANDROID, " Mobile"), [412, 915], FINGER],
  ["Android phone on its side", chrome(ANDROID, " Mobile"), [915, 412], FINGER],
  ["Android phone, desktop site", chrome(LINUX), [412, 915], FINGER],
  ["Android phone, Firefox *", "Mozilla/5.0 (Android 16; Mobile; rv:162.0) Gecko/162.0 Firefox/162.0", [412, 915], FINGER],
  ["HarmonyOS phone *", chrome("Phone; OpenHarmony 5.0", "  ArkWeb/4.1.6.1 Mobile"), [420, 900], FINGER],
]));

test("computers, whatever their window, zoom or touch screen", () => each(false, [
  ["narrow window", chrome(LINUX), [1366, 768], MOUSE],
  ["Firefox at 190 %, which makes the screen smaller", "Mozilla/5.0 (X11; Linux x86_64; rv:162.0) Gecko/20100101 Firefox/162.0", [729, 410], MOUSE],
  ["Mac, zoomed until its screen is small *", safari(MAC), [720, 450], MOUSE],
  ["Windows laptop with a touch screen", chrome("Windows NT 10.0; Win64; x64"), [1366, 768], MOUSE],
  ["Windows, zoomed, its keyboard taken off *", "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:162.0) Gecko/20100101 Firefox/162.0", [684, 456], FINGER],
]));

test("tablets", () => each(false, [
  ["iPad, which calls itself a Mac", safari(MAC), [820, 1180], FINGER],
  ["iPad mini", safari("iPad; CPU OS 18_7 like Mac OS X"), [744, 1133], FINGER],
  ["Android tablet", chrome(ANDROID), [1280, 800], FINGER],
  ["small Android tablet, desktop site", chrome(LINUX), [600, 960], FINGER],
  ["Android tablet, Firefox, which calls itself mobile *", "Mozilla/5.0 (Android 16; Mobile; rv:162.0) Gecko/162.0 Firefox/162.0", [800, 1280], FINGER],
]));

test("a folding phone is a tablet while it is open and a phone while it is closed", () => {
  each(false, [["open", chrome(ANDROID), [842, 701], FINGER]]);
  each(true, [["closed", chrome(ANDROID, " Mobile"), [412, 797], FINGER]]);
});
test("a small tablet with its display made larger counts as a phone", () => each(true, [["7 inches *", chrome(ANDROID, " Mobile"), [533, 853], FINGER]]));
test("an iPad browsing privately in a window under 600 counts as a phone", () => each(true, [["iPad *", safari(MAC), [375, 1133], FINGER]]));

test("the sentence for a phone's paper is in the page's language, and does not say which device it is", () => {
  const said = (lang: string) => /<div id="wd-phone" lang="([^"]*)" dir="ltr">([^<]*)</.exec(frameWrapper({ title: "t", lang, src: "https://app.test/doc" }))!.slice(1).join(" ");
  for (const lang of ["zh-CN", "zh"]) assert.equal(said(lang), "zh-CN 请用电脑打开这个网址，再打印。");
  for (const lang of ["en", "de", "ar"]) assert.equal(said(lang), "en To print this page, open this address on a computer.");
});

test("phone detection rule is defined only once in phone.ts", () => {
  const src = readFileSync(new URL("./phone.ts", import.meta.url), "utf8");
  assert.equal((src.match(/iPhone\|iPod/g) ?? []).length, 1, "phone detection regex should appear only once");
});
