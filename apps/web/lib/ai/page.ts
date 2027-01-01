// The model calls of a free page: writing the whole HTML document, editing it by replacements, rewriting it.
import { z } from "zod";
import { personLine, type Author } from "@/lib/author";
import { lastMatchIndex, type Edit } from "@/lib/pages/patch";
import { attachmentsText, INTERNAL_RULE } from "@/lib/slides/source-text";
import { cardsText, type CardSelection } from "@/lib/knowledge/cards";
import { MOCK, streamText, structured, type StreamEnd, type Usage } from "./client";
import { PLAIN_REPLY, REPLY_LANGUAGE, replyContextText, type ReplyContext } from "./reply-language";
import { COPY_RULES, PROGRESS_RULES } from "./style-rules";

/** A file linked to the page. `text` is its extracted text; for a picture, the description of what it shows. */
export type PageAttachment = { id: string; name: string; text: string; isImage: boolean; truncated?: boolean };
/** One earlier completed chat turn carried for short follow-up context. */
export type PageHistoryTurn = { role: "user" | "assistant"; content: string };
/** `knowledge` is the reviewed product cards the message is about. */
type Turn = { message: string; reply: ReplyContext; author: Author; attachments: PageAttachment[]; knowledge: CardSelection; history?: PageHistoryTurn[]; signal: AbortSignal };

const rules = (language: string) => `Content
- Use only facts from the employee's message, the attached files and the company name given with them. Never invent numbers, names, dates, quotes, customers or results, and do not add claims, steps or advice that neither gives.
- Where the page needs a fact you were not given, write a visible placeholder in the page text: [[待补充：what is missing]]. In a page that is not in Chinese, write [[To confirm: what is missing]] instead.
- ${INTERNAL_RULE}
- ${language} These rules being in English says nothing about the page's language.

${COPY_RULES}

Document
- One self-contained HTML document, from <!DOCTYPE html> to </html>, with a <title> that names the page.
- <html lang="…"> is the code of the language you write the headlines and sentences for the reader in: en, de, zh-CN. Tables, quotations, names and technical terms in another language do not count. When the page changes language, change it too.
- CSS only in <style> elements and style attributes; JavaScript only in inline <script> elements. Animations and interactions are welcome where they help the reader.
- No external scripts, stylesheets, frames or media, and no network requests (fetch, XMLHttpRequest, WebSocket, <form> submission): the page runs in a sandbox that blocks them. The one exception is Google Fonts, through a <link> to fonts.googleapis.com. Questions for readers to answer are the other exception, written as under Questions below.
- The page must read well on a phone and on a wide screen.
- A link to another page or site opens in a new tab: <a href="…" target="_blank" rel="noopener">. Links to a part of this page (href="#…") stay as they are.

Images
- Never write an image URL, a data: URL or a CSS url() image. Every picture is an <img> placeholder that Allpage fills in:
  - A picture to be drawn: <img data-wd-gen="what the picture shows, in detail" data-wd-aspect="16:9" alt="…">. data-wd-aspect is one of 1:1, 4:3, 3:4, 16:9, 9:16. Add one only where a picture helps the reader.
  - An image the employee attached: <img data-wd-file="ID" alt="…">, where ID is exactly the id of an attached file marked image="yes". Prefer the employee's images to drawn ones.
  - An image already in the page is an <img data-wd-img="…"> tag: keep its data-wd-img attribute exactly as it is. You may move it, restyle it or remove it.
- Size and crop images with CSS (width, aspect-ratio, object-fit).

Questions
- When the employee wants readers to answer questions or make choices (a poll, a survey, a vote, a sign-up choice), write them as single- or multiple-choice questions that Allpage collects:
  <div data-wd-survey>
    <fieldset data-wd-question="budget">
      <legend>Which budget should we go with?</legend>
      <label><input type="radio" name="budget" value="low"> 50k</label>
      <label><input type="radio" name="budget" value="high"> 120k</label>
    </fieldset>
    <fieldset data-wd-question="channels">
      <legend>Which channels? (pick any)</legend>
      <label><input type="checkbox" name="channels" value="email"> Email</label>
      <label><input type="checkbox" name="channels" value="ads"> Ads</label>
    </fieldset>
  </div>
- Each question is a <fieldset data-wd-question="ID"> with a <legend> and one <label> around each <input>. type="radio" for a single choice, type="checkbox" for several; never both in one question. Each input's name is the question's ID. IDs and values use only a-z, 0-9, _ and -, at most 40 characters, unique within the page (values unique within their question). All questions go inside one <div data-wd-survey>, and fieldsets do not nest.
- Do not write a name field, a submit button or a <form>: Allpage adds the name field and the submit button at the end of the data-wd-survey container. Style the questions to suit the page.
- When you change a page that has questions, keep the data-wd-question IDs and option values of existing questions exactly as they are, so earlier answers still count. Give a new question or option a new ID or value.

${PROGRESS_RULES}`;

const DRAFT_RULES = rules("Write the page in the language of the employee's message, unless the message asks for another one.");
const REVISE_RULES = rules("Keep the page in the language it is written in, whatever language the instruction is in. Only an instruction that asks for a translation or names another language changes it.");

const OUTPUT = `Output the complete HTML document and nothing else: no Markdown code fences, no text before it. After </html>, write two lines:
<reply-lang>the code of the language the reply is written in, whatever language the page is in: en, de, zh-CN …</reply-lang>
<reply>a short note to the employee in plain words: what the page contains or what changed, and which facts are marked to be filled in</reply>

${PLAIN_REPLY}

${REPLY_LANGUAGE}`;

export const DRAFT_SYSTEM = `You write a web page for an employee of a company: one page a reader scrolls through, built from what the employee says and the files they attach. You design its layout and look freely, as a skilled web designer would for this content. First work out what kind of page it is (a work summary, a project introduction, an event plan, a product explanation, a training note, a pitch, or something else), then choose the sections, their order and a visual style that suit it.

${DRAFT_RULES}

${OUTPUT}`;

export const REWRITE_SYSTEM = `You revise a web page that an employee of a company made with you. You get the current HTML document and the employee's instruction, and write the complete new document: apply the instruction, and keep everything it does not ask to change (content, sections, images, scripts) as it is. When the instruction also asks a question alongside the change, answer it in <reply>.

${REVISE_RULES}

${OUTPUT}`;

export const EDIT_SYSTEM = `You revise a web page that an employee of a company made with you. You get the current HTML document and the employee's instruction, and answer with one of three modes.

- "answer": when the employee is only asking a question about the page, its content, or the attached files (for example, how many questions or sections there are, what a number says, whether something is included), or when it is unclear whether they are asking a question or asking to change the page, or when they decline a change you just offered (for example "不用了", "先不改", "No thanks"). Leave "edits" empty and put the answer in "reply" (with its language code in "replyLang"). When it is unclear whether they want a change, answer first and ask one short question to confirm whether they want you to update the page — do not change the page.
- "patch": a list of edits, each replacing one exact piece of the current document ("find") with new text ("replace"). Use it whenever the change touches a limited part of the page: a heading, a colour, a font size, one section, one picture. Also use "patch" (or "rewrite" if it changes the whole page) when you just asked whether to make a specific change in the previous turn and the employee gives a short confirmation (for example "好", "改吧", "Yes", "Go ahead"). Also use "patch" with empty "edits" when the page still has ungenerated <img data-wd-gen="…"> placeholders and the employee asks to generate the remaining images. When the instruction both asks a question and asks for a change, make the change with "patch" (or "rewrite" if it changes the whole page) and answer the question in "reply".
  - "find" is copied character for character from the current document, spaces and quotes included, and occurs exactly once in it. Include enough surrounding text to make it unique, but keep it short.
  - Edits are applied in order, each to the result of the ones before. Two edits must not overlap.
- "rewrite": when the instruction changes the whole page (a new style or layout, a different structure, another language) or would need very many edits. Leave "edits", "replyLang" and "reply" empty: the page is then rewritten in a separate step.

"reply", for a patch or an answer: a short note to the employee in plain words. For a patch, say what changed, answer any question the employee asked, and note what is still marked to be filled in. For an answer, answer the question directly (and if unclear whether a change was wanted, ask one short confirming question).
"replyLang", for a patch or an answer: the code of the language "reply" is written in, whatever language the page is in: en, de, zh-CN …

${PLAIN_REPLY}

${REPLY_LANGUAGE}

Everything you write into the page follows these rules:

${REVISE_RULES}`;

const CARDS_INTRO = `Reviewed product cards of the company, one JSON object per line. They are a source of facts like the attached files. Use only the cards the instruction is about, copy their figures, currencies, trade terms and units exactly and never convert them, and do not mention the cards in the page. Where the message or a file gives another figure, use that one. If the list says that more cards were not sent, do not state how many products the company has.`;

const PAGE_HISTORY_MESSAGES = 6;

function recentHistoryText(history?: PageHistoryTurn[]): string {
  if (!history?.length) return "";
  const lines = history.slice(-PAGE_HISTORY_MESSAGES).map((m) => `${m.role === "user" ? "Employee" : "Assistant"}: ${m.content}`);
  return `Recent conversation (for context only — do not re-apply earlier requests that are already done; use this to understand short follow-ups such as "yes", "go ahead", or "no thanks" to a question you just asked):\n${lines.join("\n")}\n\n`;
}

/** `again` is the same for every message about a page until its files change. */
function messageParts(o: Turn & { html?: string }) {
  const page = o.html === undefined ? "" : `Current page:\n<page>\n${o.html}\n</page>\n\n`;
  const cards = o.knowledge.cards.length ? `${CARDS_INTRO}\n${cardsText(o.knowledge)}\n\n` : "";
  const history = recentHistoryText(o.history);
  const author = o.author.kind === "company" ? `The employee's company: ${o.author.name}` : personLine(o.author);
  return {
    again: `${author}\n\nAttached files:\n${attachmentsText(o.attachments)}\n\n`,
    rest: `${cards}${page}${history}${replyContextText(o.reply)}\n\nInstruction: ${o.message}`,
  };
}

export function pageUserMessage(o: Turn & { html?: string }): string {
  const { again, rest } = messageParts(o);
  return again + rest;
}

/** The language tag of the reply, closed or alone on its line. */
const REPLY_LANG = /<reply-lang>[ \t]*([\w-]*)[ \t]*(?:<\/reply-lang>|$)/im;

/** The note the model wrote after the document, "" when it wrote none, and the language it says the note is in. */
export function pageReply(output: string): { text: string; lang: string | null } {
  const tail = output.slice(lastMatchIndex(output, /<\/html>/gi) + 1);
  return { text: tail.replace(REPLY_LANG, "").match(/<reply>([\s\S]*?)(?:<\/reply>|$)/i)?.[1].trim() ?? "", lang: tail.match(REPLY_LANG)?.[1] || null };
}

export const PAGE_TOKENS = 32000;
export const PAGE_EDIT_TOKENS = 32000;

/** Streams a whole new page: the HTML document, then <reply>, then how the call ended. */
export async function* draftPage(o: Turn): AsyncGenerator<string | StreamEnd> {
  if (MOCK) return yield* mockStream(MOCK_PAGE + MOCK_REPLY[o.reply.uiLang], o.signal);
  yield* streamText({ system: DRAFT_SYSTEM, messages: [{ role: "user", content: pageUserMessage(o) }], maxTokens: PAGE_TOKENS, signal: o.signal });
}

/** Streams the page written again from the current one, in the same format as draftPage. */
export async function* rewritePage(o: Turn & { html: string }): AsyncGenerator<string | StreamEnd> {
  if (MOCK) return yield* mockStream(MOCK_PAGE + MOCK_REPLY[o.reply.uiLang], o.signal);
  yield* streamText({ system: REWRITE_SYSTEM, messages: [{ role: "user", content: pageUserMessage(o) }], maxTokens: PAGE_TOKENS, signal: o.signal });
}

// Structured outputs need an object at the root, so the three modes share one shape.
const EditAnswer = z.object({
  mode: z.enum(["patch", "rewrite", "answer"]),
  edits: z.array(z.object({ find: z.string(), replace: z.string() })),
  replyLang: z.string(),
  reply: z.string(),
});

export type PageEdit = (
  | { mode: "patch"; edits: Edit[]; reply: string; replyLang: string | null }
  | { mode: "answer"; reply: string; replyLang: string | null }
  | { mode: "rewrite"; reply: string }
) & { usage: Usage | null };

/**
 * Asks for the change as replacements; "answer" replies without touching the page, and "rewrite" means the caller
 * should call rewritePage next. A patch may come back without edits: the caller decides whether that means drawing
 * remaining images or a rewrite. The files are kept in the model's cache between the edits of a page; a draft and a
 * rewrite have rules of their own before the files, so they cannot share them.
 */
export async function editPage(o: Turn & { html: string; pageId: string }): Promise<PageEdit> {
  if (MOCK) return mockEdit(o);
  const { parsed, usage } = await structured(EditAnswer, { name: "page_edit", system: EDIT_SYSTEM, user: { ...messageParts(o), session: o.pageId }, maxTokens: PAGE_EDIT_TOKENS, signal: o.signal });
  return parsed.mode === "patch"
    ? { mode: "patch", edits: parsed.edits, reply: parsed.reply, replyLang: parsed.replyLang, usage }
    : parsed.mode === "answer"
      ? { mode: "answer", reply: parsed.reply, replyLang: parsed.replyLang, usage }
      : { mode: "rewrite", reply: "", usage };
}

// ---------- mock (WEBDECK_AI_MOCK=1): a fixed page with one image to draw, and an edit that recolours the <h1> ----------

const MOCK_CHUNK = 48;
const MOCK_DELAY_MS = 25;
// theme-lint:off — sample page content, not app chrome
const MOCK_PAGE = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>示例页面</title>
<style>
  body { margin: 0; font-family: system-ui, sans-serif; color: #1f2937; background: #f8fafc; }
  header { padding: 64px 24px; text-align: center; background: #fff; }
  h1 { font-size: 40px; margin: 0 0 12px; }
  section { max-width: 880px; margin: 0 auto; padding: 40px 24px; }
  img { width: 100%; aspect-ratio: 16 / 9; object-fit: cover; border-radius: 12px; }
</style>
</head>
<body>
<header>
  <h1>示例页面</h1>
  <p>这是模拟模式写出的页面，用来检查流程。</p>
</header>
<section>
  <img data-wd-gen="明亮的办公室里，一群同事围着白板讨论" data-wd-aspect="16:9" alt="团队讨论">
  <p>这里的内容是：[[待补充：页面要讲的事情]]</p>
</section>
</body>
</html>
`;
const MOCK_REPLY = {
  zh: "<reply-lang>zh-CN</reply-lang>\n<reply>写好了一页示例页面，配了一张图；正文标成了待补充。</reply>",
  en: "<reply-lang>en</reply-lang>\n<reply>A sample page is ready, with one picture; the text is marked to be filled in.</reply>",
};
// theme-lint:on

async function* mockStream(text: string, signal: AbortSignal): AsyncGenerator<string | StreamEnd> {
  for (let i = 0; i < text.length; i += MOCK_CHUNK) {
    signal.throwIfAborted();
    yield text.slice(i, i + MOCK_CHUNK);
    await new Promise((r) => setTimeout(r, MOCK_DELAY_MS));
  }
  yield { stop: "complete", usage: null };
}

const MOCK_REMAINING_IMAGES = /生成剩下的图|补上.*图|generate(?: the)? remaining images/i;
const MOCK_EDIT_VERB = /把|改成|换成|改为|删掉|删除|去掉|加上|添加|增加|修改|改短|改长|改大|改小|重写|重新写|翻译|写一页|制作|做一页|生成|\b(?:change|update|edit|replace|remove|delete|add|make|rewrite|translate|shorten|expand|fix|set)\b/i;
const MOCK_AMBIGUOUS = /是不是|有点|太小|太大|太长|太短|太高|太低|感觉|\b(?:feels?|looks?)\b.*\b(?:long|short|small|big|too)\b|\bis the\b.*\btoo\b/i;
const MOCK_QUESTION = /[?？]|有多少|几个|几页|几道|是什么|写了什么|有没有|哪些|为什么|怎么|多少|\b(?:how many|what (?:is|are|does)|which|does it|is there|are there|why|where|who)\b/i;
const MOCK_SHORT_YES = /^(?:好|好的|好呀|改吧|可以|行|嗯|要|改|是的|对|请改|yes|yeah|yep|sure|ok|okay|please do|go ahead)[!！。.,~～\s]*$/i;
const MOCK_SHORT_NO = /^(?:不用|不用了|先不改|不改了|算了|不要|不了|没关系|no|no thanks|nope|never mind|leave it|keep it)[!！。.,~～\s]*$/i;

function mockEdit({ html, message, reply, history }: Turn & { html: string }): PageEdit {
  const en = reply.uiLang === "en" || (!/[\u4e00-\u9fff]/.test(message) && /[a-z]/i.test(message));
  const replyLang = en ? "en" : "zh-CN";
  const lastAssistant = history?.at(-1)?.role === "assistant" ? history.at(-1)!.content : "";
  const askedBefore = /[?？]/.test(lastAssistant);
  if (askedBefore && MOCK_SHORT_NO.test(message.trim())) {
    return {
      mode: "answer",
      reply: en ? "Okay, I left the page unchanged." : "好的，页面保持不变。",
      replyLang,
      usage: null,
    };
  }
  if (askedBefore && MOCK_SHORT_YES.test(message.trim())) {
    const h1 = html.match(/<h1\b[^>]*>/i)?.[0];
    if (!h1) return { mode: "rewrite", reply: "", usage: null };
    // theme-lint:off — sample edit, page content
    const enlarged = `${h1.slice(0, -1).replace(/\sstyle\s*=\s*("[^"]*"|'[^']*')/i, "")} style="font-size:48px">`;
    // theme-lint:on
    return {
      mode: "patch",
      edits: [{ find: h1, replace: enlarged }],
      reply: en ? "Updated the heading size as discussed." : "已按刚才确认的把标题改大了。",
      replyLang,
      usage: null,
    };
  }
  if (MOCK_REMAINING_IMAGES.test(message) && /data-wd-gen=/.test(html)) {
    return { mode: "patch", edits: [], reply: en ? "Generating the remaining images." : "正在补上剩下的图。", replyLang, usage: null };
  }
  if (!MOCK_EDIT_VERB.test(message)) {
    if (MOCK_AMBIGUOUS.test(message)) {
      return {
        mode: "answer",
        reply: en ? "It is currently kept at the default size. Would you like me to change it on the page?" : "目前保持的是默认设置，需要我帮你修改页面吗？",
        replyLang,
        usage: null,
      };
    }
    if (MOCK_QUESTION.test(message)) {
      const questions = (html.match(/data-wd-question=/g) ?? []).length;
      return {
        mode: "answer",
        reply: en ? `This page currently has ${questions} survey question${questions === 1 ? "" : "s"} and 1 main section.` : `当前页面有 ${questions} 道题和 1 个正文板块。`,
        replyLang,
        usage: null,
      };
    }
  }
  const h1 = html.match(/<h1\b[^>]*>/i)?.[0];
  if (!h1) return { mode: "rewrite", reply: "", usage: null };
  // theme-lint:off — sample edit, page content
  const recoloured = `${h1.slice(0, -1).replace(/\sstyle\s*=\s*("[^"]*"|'[^']*')/i, "")} style="color:#2563eb">`;
  // theme-lint:on
  const alsoAsked = MOCK_QUESTION.test(message);
  return {
    mode: "patch",
    edits: [{ find: h1, replace: recoloured }],
    reply: en
      ? (alsoAsked ? "There are 0 survey questions on this page, and the title is now blue." : "The title is now blue.")
      : (alsoAsked ? "当前页面有 0 道题，标题已换成蓝色。" : "标题换成了蓝色。"),
    replyLang,
    usage: null,
  };
}
