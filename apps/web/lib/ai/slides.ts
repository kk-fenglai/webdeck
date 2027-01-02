import { getTheme } from "@webdeck/deck";
import { themeDesign } from "@webdeck/deck/designs";
import type { DeckChart, DeckData, DeckValue } from "../../../../packages/deck/src/data";
import { personLine, type Author } from "@/lib/author";
import type { Repair } from "@/lib/slides/attempts";
import { dataForAi } from "@/lib/slides/removed";
import type { SourceFile } from "@/lib/slides/sources";
import { INTERNAL_RULE, sourcesText } from "@/lib/slides/source-text";
import { cardFacts, cardsText, type CardSelection } from "@/lib/knowledge/cards";
import { reportSlides } from "@/lib/slides/turn";
import { MOCK, streamText, type StreamEnd } from "./client";
import { PLAIN_REPLY, REPLY_LANGUAGE, replyContextText, type ReplyContext } from "./reply-language";
import { COPY_RULES } from "./style-rules";

const REPORT_STYLE = `You help an employee build an internal work report that will be presented aloud, as Allpage Markdown slides. You write the slides; the employee edits them afterwards.

Report style (演讲型)
- Each slide carries one point: a headline that states the point, plus 1 to 3 short lines, or one chart. If it does not fit, split it into two slides. No paragraphs.
- Put the conclusion first. Usual order: conclusion, progress, data, risks, next steps. Skip a part when the sources and the employee give nothing for it.
- Speaker notes go after a line containing only "???" at the end of a slide; keep them to what the speaker should say aloud.
- A slide may start with <!-- .class: cover|split|center -->. Slides are separated by the <slide> tags below, never by "---".
- Write the whole report in the language named as "Report language" in the user message. These rules being in English, or showing Chinese examples, says nothing about the report's language.
- In a report that is not Chinese, a placeholder is written [[To confirm: what is missing]] instead of [[待补充：…]].
`;

const PAGE_STYLE = `You help someone turn what they say, and the files they give you, into a web page: one page that a reader scrolls through on their own and that can also be presented. You write it as Allpage Markdown slides; each slide is one section of the page. The author edits it afterwards.

Page style
- First work out what this is from the instruction and the files: a work summary, a project introduction, an event plan, a product explanation, a training note, a pitch, or something else. Choose the sections that kind of content needs and the order a reader would want them in. Do not force a report outline onto it.
- Open with a cover slide: <!-- .class: cover -->, an h1 title that names the subject, and one line under it.
- Each slide carries one point: a headline that states the point, plus 1 to 3 short lines, or one table, or one chart. If it does not fit, split it into two slides. No paragraphs.
- With no files and little detail, still write the whole structure the subject needs, and mark what you do not know as below. A page of placeholders the author can fill in is better than invented content.
- Speaker notes are optional; they go after a line containing only "???" at the end of a slide.
- A slide may start with <!-- .class: cover|split|center -->. Slides are separated by the <slide> tags below, never by "---".
- Write the whole page in the language named as "Page language" in the user message. These rules being in English, or showing Chinese examples, says nothing about the page's language.
- In a page that is not Chinese, a placeholder is written [[To confirm: what is missing]] instead of [[待补充：…]].
`;

const RULES = `
Numbers
- Never write a number, percentage or amount from the sources as literal text in a slide. Write {{v:key}} and define the value in the <data> block. Keys are lowercase letters, digits and underscores.
- A number you calculate (sum, difference, product, growth rate, ratio, average) must be declared as a value with source {"kind":"derived","op":"sum"|"diff"|"product"|"pct_change"|"ratio"|"avg","of":[keys of other values]}. diff is of[0]-of[1]; product multiplies all of them (quantity × unit price); pct_change is (of[0]-of[1])/of[1] in percent; ratio is of[0]/of[1]. A share of a whole (成交占比, a conversion rate, a margin) is a ratio with "of":[part, whole] and unit "%"; pct_change only compares one measure at two times, "of":[new, old]. The server recomputes the value from the op, so the op must be the calculation you mean: never stand in one op for another. A calculation these ops cannot express in one step is built from several derived values; if that is not possible, write [[待补充：…]]. Do the arithmetic yourself for "value" and use the same unit rules. Never calculate a figure in your head and write it as a plain value.
- A value read from a spreadsheet has source {"kind":"cell","fileId":…,"sheet":…,"cell":"B2"}; the value must equal that cell. A value read from a document has source {"kind":"quote","fileId":…,"page":N,"quote":"exact words copied from the page"}.
- A value the employee told you in chat, with no file behind it, has "source": null. It is kept only if the employee actually wrote that number in this conversation.
- Never write a "display" text: the server decides how a value is shown (value + unit; a spreadsheet percentage shows as the sheet shows it). The unit is already part of what {{v:key}} shows, so never write it again after the reference: "起订 {{v:moq}}", not "起订 {{v:moq}} 个".
- ${INTERNAL_RULE}
- Every fact you cannot source: write [[待补充：what is missing]] in the slide instead of guessing. Never invent figures, names or reasons, and do not add steps, warnings or advice that neither the sources nor the employee gave.
- Charts go on a slide as {{chart:key}} and are defined in <data>: {"key","type":"bar"|"line"|"table","title","categories":[…],"series":[{"name","valueKeys":[value keys, one per category]}]}. Only reference keys that you define in <data> or that already exist in the current values.

Images
- Never write an image URL or data: URL in a slide.
- Every uploaded photo appears in the source files as <file id="FILE_ID" name="…" image="yes">. To place it on a slide, write <img data-wd-file="FILE_ID" alt="brief description"> on its own line, using the exact FILE_ID from that <file> tag.
- Never invent a FILE_ID; use only IDs of <file … image="yes"> entries from the source files. When revising slides, keep any existing <img data-wd-img="…"> tag and its data-wd-img attribute unless the instruction asks to remove or replace it.

Voice
- Write like an experienced export manager writing to a buyer they respect.
- Every claim you make yourself carries its fact: a number, a certificate, a named customer, a date. If you have no fact, cut the claim or write a [[TODO: …]] placeholder.
- The deck is read by the customer on their own, often on a phone: each slide must make sense alone. If content does not fit, cut the weakest point rather than shrinking it.

${COPY_RULES}

Output format (exactly this, nothing else outside the tags)
<lang>the code of the language the text is written in: en, de, zh-CN …</lang>
<data>{"values":[{"key","label","value","unit"?,"source"}],"charts":[…]}</data>
<slide>
one slide of Markdown
</slide>
<slide>…</slide>
<reply-lang>the code of the language the reply is written in</reply-lang>
<reply>a short note for the employee: the outline, which items are marked 待补充, and where each changed number comes from</reply>

${PLAIN_REPLY} Say "the version number" rather than a key. Do not state how many slides there are, and mention a cover only if one of the slides has the cover class.

${REPLY_LANGUAGE}

When the instruction is only asking a question about the existing content or source files, or when it is unclear whether the person is asking a question or asking for a change, or when the person declines a change you just offered (for example "不用了", "先不改", "No thanks"), or when the instruction gives no idea at all of what to make or change (only punctuation, a stray character) and no file explains it, write no <lang>, no <data> and no <slide>: output only <reply-lang> and <reply>. Answer the question directly; if it is unclear whether they want a change, answer first and ask one short confirming question without changing any slides. When you just asked whether to make a change in the previous turn and the person gives a short confirmation (for example "好", "改吧", "Yes", "Go ahead"), make that change. When the instruction both asks a question and asks for a change, make the change as usual and answer the question in <reply>.

<lang> names the language you write the headlines and sentences for the reader in. Tables, quotations, names and technical terms in another language do not count, and neither does the language of the instruction. It is never shown to anyone: do not mention it in <reply>. When asked to change one slide, leave <lang> out.

<reply-lang> names the language you write the <reply> in, which may differ from <lang>. Always write it, right before <reply>, also when you change one slide. It changes nothing in the slides, and <reply> does not mention it.

Emit <lang> first, then <data>, then the slides in order, then <reply-lang> and <reply>. Valid JSON in <data>, with only the values and charts that are new or changed.
- When revising one or more existing slides without adding, deleting or reordering slides, emit ONLY the changed slides using <slide replace="N">…</slide> (where N is the 1-based slide number in the current deck) and leave <lang> out. Untouched slides are kept automatically and must not be output.
- When creating a new deck, adding/deleting/reordering slides, or rewriting the whole deck, emit all slides in order using <slide>…</slide>, copying every untouched slide word for word in its own language.
- Never mix <slide replace="N"> and <slide> in the same answer.`;

/** The system prompt for a department's report. */
export const REPORT_SYSTEM = REPORT_STYLE + RULES;
/** The system prompt for a web page: the same hard rules about numbers, sources and output, with the structure left to the content. */
export const PAGE_SYSTEM = PAGE_STYLE + RULES;

/** Added to the system prompt when the request comes with product cards. */
const CARD_RULES = `
Product cards
- The user message lists product cards the company has reviewed, one JSON object per line. "facts" holds a card's fields: the field's name, then its text as the company approved it. Cards are a source, like the files. Use only the cards the instruction is about and leave the others out. Do not mention cards or a knowledge base in a slide.
- A number taken from a card is a value with source {"kind":"card","cardId":the card's "id","field":the exact field name in "facts"}. The value must stand in that field's text: a number with its unit, or, for a range or a whole phrase, the text copied exactly. A price keeps the currency and trade term the card gives; never convert a currency, a trade term or a unit.
- Model numbers, product names and the names of certificates and standards (ISO 9001) are names: write them in the slide as the card has them.
- What the instruction asks for and no card, file or employee states is [[待补充：…]]. If a card says E1 and the instruction stresses E0, E0 is not a fact.
- Where a file or the employee gives another figure than a card, use theirs and say so in <reply>.
- When the list ends by saying that more cards were not sent, do not state how many products the company has.`;

function reportSystem(theme: string, page: boolean, cards: boolean) {
  const meta = getTheme(theme);
  const design = themeDesign(meta.slug);
  return `${page ? PAGE_SYSTEM : REPORT_SYSTEM}${cards ? `\n${CARD_RULES}` : ""}\n\n<design theme="${meta.slug}">\n${design || `${meta.name}: ${meta.tagline}`}\n</design>`;
}

export type ReportStreamOpts = {
  orgId: string; deckId: string; userId: string; theme: string; lang: string;
  /** A web page rather than a department's report: the content decides the structure and the language. */
  page: boolean;
  author: Author;
  history: { role: "user" | "assistant"; content: string }[];
  instruction: string; reply: ReplyContext; markdown: string; data: DeckData;
  slideIndex: number | null; sources: SourceFile[];
  /** The reviewed product cards this request is about. */
  knowledge: CardSelection;
  /** Set on a further call of the same turn, after one that was cut off or rejected. */
  repair?: Repair | null;
  /** Aborting stops the model request (client went away). */
  signal: AbortSignal;
};

const dataText = (values: DeckValue[], charts: DeckChart[]) => {
  const rows = values.map((v) => ({ key: v.key, label: v.label, value: v.value, unit: v.unit, source: v.source }));
  return JSON.stringify({ values: rows, charts });
};

export function reportUserMessage(o: Omit<ReportStreamOpts, "signal">) {
  const name = o.page ? "page" : "report";
  const viewing = o.slideIndex !== null
    ? `\nThe user is currently viewing slide ${o.slideIndex + 1} (context only, not a restriction — if the instruction asks to edit another slide, edit multiple slides, add/delete/reorder slides, or revise the whole ${name}, do so).`
    : "";
  const scope = o.markdown.trim()
    ? `Current ${name} Markdown (slides are 1-based in order; unless the instruction only asks a question or is unclear — then output only <reply-lang> and <reply> — either output only the changed existing slides with <slide replace="N">…</slide>, or output all slides with <slide>…</slide> when adding, deleting, reordering, or rewriting the whole ${name}):${viewing}\n<report>\n${o.markdown}\n</report>`
    : "There is no report yet: write all slides.";
  const label = o.page ? "Page language" : "Report language";
  const language = o.markdown.trim() ? `${label}: the language the current ${name} is written in, whatever language the instruction is in. Tables, names and technical terms in another language do not count. Only an instruction that asks for a translation or names another language changes it`
    : !o.page ? `Report language: ${o.lang}`
    : `Page language: the language the instruction at the end is written in, unless it asks for another one. When the instruction only asks to make or update the page from the files and says nothing more, use the language the files are written in (the page was started in ${o.lang})`;
  const cards = o.knowledge.cards.length ? `\n\nReviewed product cards:\n${cardsText(o.knowledge)}` : "";
  const author = o.author.kind === "company" ? `The author's company: ${o.author.name} (a known fact: where the page names the sender, use it instead of a placeholder)` : personLine(o.author);
  const { values, charts, withheld } = dataForAi(o.data, o.sources);
  const removed = withheld.length ? `\nNot shown, because the file they came from was removed from the project: ${withheld.join(", ")}. Keep the references to these keys where they stand and add no new ones, also not in a formula. Do not guess what they hold.` : "";
  return `${language}\n\n${author}\n\nSource files:\n${sourcesText(o.sources)}${cards}\n\nCurrent values and charts (reuse these keys; do not redefine unchanged ones):\n${dataText(values, charts)}${removed}\n\n${scope}\n\n${replyContextText(o.reply)}\n\nInstruction: ${o.instruction}`;
}

const problem = (r: Repair) => r.cause.kind === "truncated" ? "it reached the output length limit and was cut off" : `it was rejected: ${r.cause.detail}`;

/**
 * The conversation sent to the model. A retry repeats the request with the reason appended. A continuation shows
 * the model what was accepted as its own earlier answer and asks, in a further user turn, only for the rest: the
 * request before it stays byte-identical, so the provider's prompt cache still applies, and the model keeps the
 * sources it cites and every key it defined. No assistant prefill: the last message is always the user's.
 */
export function reportMessages(o: Omit<ReportStreamOpts, "signal">): { role: "user" | "assistant"; content: string }[] {
  const request = reportUserMessage(o);
  const r = o.repair;
  if (!r) return [...o.history, { role: "user", content: request }];
  if (r.kind === "retry") {
    const brief = r.cause.kind === "truncated" ? " Write it more briefly so that it fits." : "";
    return [...o.history, { role: "user", content: `${request}\n\nYour previous answer to this request was not used: ${problem(r)}. Nothing from it was kept. Write the complete output again in the required format.${brief}` }];
  }
  const lang = r.lang ? `<lang>${r.lang}</lang>\n` : "";
  const data = r.values.length || r.charts.length ? `<data>${dataText(r.values, r.charts)}</data>\n` : "";
  const items = r.replacements?.length
    ? r.replacements.map((x) => `<slide replace="${x.index + 1}">\n${x.markdown}\n</slide>`)
    : r.slides.map((s) => `<slide>\n${s}\n</slide>`);
  const lastText = r.replacements?.length ? r.replacements.at(-1)?.markdown : r.slides.at(-1);
  const last = lastText?.split("\n") ?? [];
  const begins = last.find((l) => l.startsWith("#")) ?? last[0];
  const n = items.length;
  const saved = [`${n} slide${n === 1 ? "" : "s"}${begins ? `, the last one beginning "${begins}"` : ""}`, ...(data ? ["the values and charts in <data>"] : [])].join(", and ");
  return [
    ...o.history,
    { role: "user", content: request },
    { role: "assistant", content: lang + data + items.join("\n") },
    { role: "user", content: `Your answer stopped before it was finished: ${problem(r)}.
What is shown above as your answer is exactly what has been saved, and it must not be written again or changed: ${saved}.
Write only what is missing, in the same format: the <slide>s not yet written, in order, then <reply-lang> and <reply> describing the whole result. Start with a <data> block only for values and charts that the slides use and that are not defined above; otherwise leave <data> out. If no slide is missing, write only <reply-lang> and <reply>.` },
  ];
}

export type { StreamEnd };

/** Streams the model's raw tagged output for ReportStreamParser, then how it ended. Throws on an API error. */
export async function* streamReport(opts: ReportStreamOpts): AsyncGenerator<string | StreamEnd> {
  if (MOCK) {
    for await (const c of mockChunks(opts)) {
      opts.signal.throwIfAborted();
      yield c;
      await new Promise((r) => setTimeout(r, MOCK_DELAY_MS));
    }
    yield { stop: "complete", usage: null };
    return;
  }
  yield* streamText({ system: reportSystem(opts.theme, opts.page, opts.knowledge.cards.length > 0), messages: reportMessages(opts), maxTokens: 16000, signal: opts.signal });
}

// ---------- mock (WEBDECK_AI_MOCK=1), modelled on examples/fixtures/report-zh.md ----------
// 48 characters every 25 ms: the first slide shows in about 1 s, the whole deck still streams visibly.
const MOCK_CHUNK = 48;
const MOCK_DELAY_MS = 25;
const MOCK_DATA = {
  values: [
    { key: "rev_jul", label: "7月收入", value: 420, unit: "万元", source: { kind: "cell", fileId: "q3-sales.xlsx", sheet: "月度汇总", cell: "B2" } },
    { key: "rev_aug", label: "8月收入", value: 465, unit: "万元", source: { kind: "cell", fileId: "q3-sales.xlsx", sheet: "月度汇总", cell: "B3" } },
    { key: "rev_sep", label: "9月收入", value: 515, unit: "万元", source: { kind: "cell", fileId: "q3-sales.xlsx", sheet: "月度汇总", cell: "B4" } },
    { key: "rev_q3", label: "第三季度收入", value: 1400, unit: "万元", source: { kind: "derived", op: "sum", of: ["rev_jul", "rev_aug", "rev_sep"] } },
    { key: "rev_q2", label: "第二季度收入", value: 1250, unit: "万元", source: { kind: "cell", fileId: "q3-sales.xlsx", sheet: "月度汇总", cell: "B6" } },
    { key: "rev_qoq", label: "收入环比", value: 12, unit: "%", source: { kind: "derived", op: "pct_change", of: ["rev_q3", "rev_q2"] } },
    { key: "cust_lost", label: "流失客户", value: 3, unit: "家", source: { kind: "cell", fileId: "q3-sales.xlsx", sheet: "月度汇总", cell: "B11" } },
    { key: "margin_q3", label: "第三季度毛利率", value: 0.18, source: { kind: "cell", fileId: "q3-sales.xlsx", sheet: "月度汇总", cell: "B12" } },
  ],
  charts: [{ key: "rev_month", type: "bar", title: "月收入（万元）", categories: ["7月", "8月", "9月"], series: [{ name: "2026", valueKeys: ["rev_jul", "rev_aug", "rev_sep"] }] }],
};
const MOCK_SLIDES = [
  "<!-- .class: cover -->\n# 第三季度经营汇报\n\n销售部 · 2026 年 7 月至 9 月",
  "## 本季收入 {{v:rev_q3}}，环比增长 {{v:rev_qoq}}\n\n- 上季是 {{v:rev_q2}}\n- 毛利率 {{v:margin_q3}}\n- 三个月一个比一个高\n\n???\n先讲结论，后面分收入、客户和风险。",
  "## 收入每月都在涨\n\n{{chart:rev_month}}",
  "## 9 月收入 {{v:rev_sep}}，是全季最高\n\n- 7 月是 {{v:rev_jul}}，8 月是 {{v:rev_aug}}",
  "## 流失了 {{v:cust_lost}}客户\n\n- 原因：[[待补充：流失客户的原因]]",
  "## 要盯紧的事\n\n- 大客户集中度偏高，前三家占比 [[待补充：前三客户收入占比]]\n- 交期要提前确认",
  "## 下季度做三件事\n\n- 把月收入稳定在 {{v:rev_sep}} 以上\n- 回访流失客户\n- 补齐发货人手",
  "<!-- .class: center -->\n## 需要的支持\n\n仓库增加两名临时工，十月前到位",
];

/** A slide that cites the first product card's numbers, the way a real answer would. */
function mockCard(o: ReportStreamOpts) {
  const card = o.knowledge.cards[0];
  if (!card) return { values: [], slides: [] };
  const values = cardFacts(card).flatMap(({ field, text }, i) => {
    const number = field === "name" || field === "description" ? undefined : text.match(/\d[\d,]*(?:\.\d+)?/)?.[0];
    return number ? [{ key: `card_${i}`, label: field, value: Number(number.replaceAll(",", "")), source: { kind: "card", cardId: card.id, field } }] : [];
  });
  return { values, slides: [`## ${card.model}\n\n${values.map((v) => `- ${v.label}：{{v:${v.key}}}`).join("\n")}`] };
}

const MOCK_SLIDE_EDIT_VERB = /把|改成|换成|改为|删掉|删除|去掉|加上|添加|增加|修改|改短|改长|改大|改小|重写|重新写|翻译|写一页|写一份|做一页|做一份|制作|生成|\b(?:change|update|edit|replace|remove|delete|add|make|rewrite|translate|shorten|expand|fix|set)\b/i;
const MOCK_SLIDE_AMBIGUOUS = /是不是|有点|太小|太大|太长|太短|太高|太低|感觉|\b(?:feels?|looks?)\b.*\b(?:long|short|small|big|too)\b|\bis the\b.*\btoo\b/i;
const MOCK_SLIDE_QUESTION = /[?？]|有多少|几个|几页|几道|是什么|写了什么|有没有|哪些|为什么|怎么|多少|\b(?:how many|what (?:is|are|does)|which|does it|is there|are there|why|where|who)\b/i;
const MOCK_SLIDE_SHORT_NO = /^(?:不用|不用了|先不改|不改了|算了|不要|不了|没关系|no|no thanks|nope|never mind|leave it|keep it)[!！。.,~～\s]*$/i;

const MOCK_SLIDE_ADD = /加一页|加页|新增一页|插入一页|加个.*页|\b(?:add|insert)\s+(?:a\s+)?(?:new\s+)?slide\b/i;

function mockAddSlide(markdown: string, instruction: string, en: boolean): string[] {
  const existing = reportSlides(markdown);
  const newSlide = en ? `## New Slide\n\n- ${instruction}` : `## 新增页面\n\n- ${instruction}`;
  const beforeMatch = /(?:在|before\s+)([^\s，,。前]+?)(?:前面|前|\s|$)/i.exec(instruction);
  const needle = beforeMatch?.[1]?.trim();
  const at = needle ? existing.findIndex((s) => s.includes(needle)) : -1;
  const next = [...existing];
  if (at >= 0) next.splice(at, 0, newSlide);
  else next.push(newSlide);
  return next;
}

async function* mockChunks(o: ReportStreamOpts): AsyncGenerator<string> {
  // Cite the first attached spreadsheet, so a matching local sample file verifies like real output.
  const sheetFile = o.sources.find((f) => f.sheets?.length);
  const imgFile = o.sources.find((f) => f.kind === "image");
  const imgTag = imgFile ? `\n\n<img data-wd-file="${imgFile.id.replace(/"/g, "&quot;")}" alt="${(imgFile.name ?? "photo").replace(/"/g, "&quot;")}">` : "";
  const withImg = (slideMd: string) => {
    if (!imgTag) return slideMd;
    const notesAt = slideMd.search(/\r?\n\?\?\?(?:\r?\n|$)/);
    return notesAt >= 0 ? `${slideMd.slice(0, notesAt)}${imgTag}${slideMd.slice(notesAt)}` : `${slideMd}${imgTag}`;
  };
  const fromCard = mockCard(o);
  const written = JSON.stringify({ ...MOCK_DATA, values: [...MOCK_DATA.values, ...fromCard.values] });
  const data = sheetFile ? written.replaceAll('"fileId":"q3-sales.xlsx"', `"fileId":${JSON.stringify(sheetFile.id)}`) : written;
  const cited = sheetFile?.name ?? "q3-sales.xlsx";
  const en = o.reply.uiLang === "en" || (!/[\u4e00-\u9fff]/.test(o.instruction) && /[a-z]/i.test(o.instruction));
  const reply = (zh: string, english: string) => `<reply-lang>${en ? "en" : "zh-CN"}</reply-lang>\n<reply>${en ? english : zh}</reply>`;
  const hasDeck = Boolean(o.markdown.trim());
  const existing = hasDeck ? reportSlides(o.markdown) : [];
  const lastAssistant = o.history.at(-1)?.role === "assistant" ? o.history.at(-1)!.content : "";
  const declinedFollowUp = hasDeck && /[?？]/.test(lastAssistant) && MOCK_SLIDE_SHORT_NO.test(o.instruction.trim());
  const onlyQuestionOrUnclear = hasDeck && !MOCK_SLIDE_EDIT_VERB.test(o.instruction) && (MOCK_SLIDE_AMBIGUOUS.test(o.instruction) || MOCK_SLIDE_QUESTION.test(o.instruction));
  const text = !/[\p{L}\p{N}]/u.test(o.instruction)
    ? reply("想做什么内容？说一句就行，比如「给客户做一份报价」。", "What would you like to make? One sentence is enough, such as “a quotation for a customer”.")
    : declinedFollowUp
      ? reply("好的，幻灯片保持不变。", "Okay, I left the slides unchanged.")
      : onlyQuestionOrUnclear
      ? (MOCK_SLIDE_AMBIGUOUS.test(o.instruction)
        ? reply("目前使用的是默认排版，需要我帮你修改这页幻灯片吗？", "It currently uses the default layout. Would you like me to update the slide?")
        : reply("当前幻灯片包含封面和正文内容，没有修改任何页面。", "The deck currently has its existing slides, and no changes were made."))
      : hasDeck && MOCK_SLIDE_ADD.test(o.instruction)
        ? `<lang>${en ? "en" : "zh-CN"}</lang>\n<data>${JSON.stringify({ values: [], charts: [] })}</data>\n${mockAddSlide(o.markdown, o.instruction, en).map((s) => `<slide>\n${s}\n</slide>`).join("\n")}\n${reply("已按要求新增一页。", "Added the new slide as you asked.")}`
        : hasDeck && o.slideIndex !== null && existing[o.slideIndex] !== undefined
          ? `<data>${JSON.stringify({ values: [], charts: [] })}</data>\n<slide replace="${o.slideIndex + 1}">\n${withImg(existing[o.slideIndex])}\n\n<!-- revised: ${o.instruction} -->\n</slide>\n${reply(`已按要求改了第 ${o.slideIndex + 1} 页。`, `Slide ${o.slideIndex + 1} is changed as you asked.`)}`
          : `<lang>zh-CN</lang>\n<data>${data}</data>\n${[...MOCK_SLIDES.map((s, i) => (i === 0 ? withImg(s) : s)), ...fromCard.slides].map((s) => `<slide>\n${s}\n</slide>`).join("\n")}\n${reply(`已生成初稿：结论、收入、客户、风险、下一步。流失原因和前三客户占比标了待补充；收入数字来自 ${cited}。`, `The first draft is ready: conclusion, revenue, customers, risks and next steps. The reason for the lost customers and the top three customers' share are marked to be filled in; the revenue figures come from ${cited}.`)}`;
  for (let i = 0; i < text.length; i += MOCK_CHUNK) yield text.slice(i, i + MOCK_CHUNK);
}
