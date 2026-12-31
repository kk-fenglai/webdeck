// The line at the foot of a published link that tells the reader what is recorded about their visit. It is added when
// the page is served, so links published earlier have it too. It must name every kind of thing
// /p/<slug>/visit and /p/<slug>/answers store, and nothing they do not: change it together with them.
import type { DeckKind } from "@/lib/kinds";

type Recorded = {
  kind: DeckKind;
  /** The language of the page the reader gets; every language but Chinese reads the English text. */
  lang: string;
  /** The link asked for an email, so it is stored with the visit. */
  email: boolean;
  /** The page asks questions, so a submission is stored as well. */
  questions?: boolean;
  /** The page keeps something in the reader's browser. It never reaches us. */
  keeps?: boolean;
};

/** The texts we add to a reader's page are in Chinese and English; every other language reads the English. */
export const isZh = (lang: string) => /^zh\b/i.test(lang);

export function privacyText({ kind, lang, email, questions, keeps }: Recorded): string {
  // clicks inside a free page stay in its sandboxed frame, so none are recorded there
  const slides = kind === "slides";
  if (isZh(lang)) {
    const items = ["打开时间和次数", "国家和城市", "设备和浏览器", "语言", "访问来源", slides ? "各页停留时间" : "停留时间", "浏览到的位置", ...(slides ? ["按钮点击"] : []), ...(email ? ["您填写的邮箱"] : [])];
    return `本页会记录您的访问，供发送方了解：${items.join("、")}；并用存在浏览器里的编号识别同一台设备。`
      + (questions ? "提交回答时，还会保存您的姓名、回答，以及由 IP 地址生成的编号（用于防止频繁提交）。" : "")
      + (keeps ? "本页会把您的进度存在这个浏览器里，不会发送给我们。" : "");
  }
  const items = ["when and how often you open it", "country and city", "device", "browser", "language", "how you got here", slides ? "time per section" : "reading time", "scrolling", ...(slides ? ["button clicks"] : []), ...(email ? ["the email you gave"] : [])];
  return `This page records your visit for the sender: ${items.slice(0, -1).join(", ")} and ${items.at(-1)}. An ID kept in your browser recognises this device.`
    + (questions ? " If you submit answers, your name, your answers and a code made from your IP address (to limit repeat submissions) are saved too." : "")
    + (keeps ? " Your progress is kept in this browser and is not sent to us." : "");
}

/** The note's element. The text direction is its own: a right-to-left page gets the English text. */
const element = (o: Recorded) => `<div id="wd-privacy" role="note" lang="${isZh(o.lang) ? "zh-CN" : "en"}" dir="ltr">${privacyText(o)}</div>`;

const TEXT = "box-sizing:border-box;margin:0;text-align:center;text-wrap:pretty";

/**
 * For the end of the slides' body: the last thing on the scrolling page, in the colours of the section above it. The
 * side padding keeps it clear of the fixed "Present" button. Decks stored before the scrolling form have only the
 * plain theme colours, on a --wd-stage background. Hidden when presenting and in print.
 */
export const slidesPrivacyNote = (o: Omit<Recorded, "kind" | "questions" | "keeps">) =>
  `<style>#wd-privacy{display:none}@media screen{body:not(.wd-present) #wd-privacy{display:block;${TEXT};padding:20px max(120px,calc(50% - 440px)) 24px;font:400 12px/1.6 var(--wd-font,system-ui),system-ui,sans-serif;letter-spacing:0;background:var(--wd-stage);color:color-mix(in srgb,var(--wd-fg) 72%,var(--wd-stage))}body.wd-web #wd-privacy{background:none;color:var(--wd-web-muted)}}@media screen and (max-width:900px){body:not(.wd-present) #wd-privacy{padding:16px 22px 20px}}</style>${element({ ...o, kind: "slides" })}`;

/**
 * For frameWrapper: a strip under the frame. It is outside the page's own document, whose styles and scripts cannot
 * reach it, and takes its own room, so it covers nothing however long the page is.
 */
export const pagePrivacyNote = (o: Omit<Recorded, "kind">) =>
  // theme-lint:off — drawn beside the user's page, whose colours the wrapper cannot know
  `<style>#wd-privacy{flex:none;${TEXT};padding:6px max(12px,calc(50% - 520px));font:400 11px/1.45 system-ui,sans-serif;background:#f4f4f2;color:#62625d;border-top:1px solid #e2e2de}@media (prefers-color-scheme:dark){#wd-privacy{background:#1c1c1b;color:#a6a6a0;border-color:#30302e}}@media print{#wd-privacy{display:none}}</style>${element({ ...o, kind: "page" })}`;
  // theme-lint:on
