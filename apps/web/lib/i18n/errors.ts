// Every reason WebDeck gives a person, by code. A code and its parameters are thrown, answered by an API, stored and put
// in an address; they become a sentence only where someone reads them. Shared by server and browser code.
import type { Lang } from "./core";

/** What a parameter may hold, by its name. Never an error's own message. */
const PARAMS = {
  n: "number", max: "number", status: "number",
  /** Names and labels someone or the model wrote. */
  name: "text", card: "text", field: "text", sheet: "text", cell: "text", op: "text", type: "text",
  /** A file extension or a content type. */
  ext: "token", mime: "token",
  /** What the AI wrote to the person instead of a page. */
  reply: "reply",
  /** Another entry of this list. */
  reason: "message",
} as const;
type ParamName = keyof typeof PARAMS;
type ParamOf<P extends ParamName> = (typeof PARAMS)[P] extends "number" ? number : (typeof PARAMS)[P] extends "message" ? Message : string;

type Names<S extends string> = S extends `${string}{${infer P}}${infer Rest}` ? P | Names<Rest> : never;
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
/** Reasons that follow a "…: {reason}" entry start in lower case in English. */
export const ERRORS = {
  unknown: { zh: "出了点问题，没有记下具体原因。请再试一次；如果一直这样，请联系网站管理员", en: "Something went wrong, and the exact reason was not recorded. Please try again. If it keeps happening, contact the site's administrator" },
  forbidden: { zh: "没有权限", en: "You don't have permission" },
  unauthorized: { zh: "登录已过期，请重新登录", en: "You have been signed out. Please sign in again" },
  "space.left": { zh: "你已不在这个空间里，刚才的操作没有执行。", en: "You are no longer in that space, so nothing was changed." },

  // projects and versions
  "project.name": { zh: "请填写工程名称", en: "Enter a project name" },
  "project.create": { zh: "创建失败，请重试", en: "Couldn't create it. Please try again." },
  "project.info": { zh: "保存失败，请重试", en: "Could not save, please try again" },
  "department.missing": { zh: "部门不存在", en: "Department not found" },
  "department.period": { zh: "请选择部门并填写时间段", en: "Choose a department and enter a period" },
  "content.invalid": { zh: "内容无效", en: "This content can't be saved" },
  "content.none": { zh: "还没有内容", en: "There is no content yet" },
  "page.missing": { zh: "页面不存在", en: "Page not found" },
  "slides.missing": { zh: "幻灯片不存在", en: "Slides not found" },
  "slide.missing": { zh: "第 {n} 页不存在", en: "There is no slide {n}" },
  "slide.last": { zh: "至少保留一页", en: "At least one slide has to stay" },
  "slide.gone": { zh: "要改的那一页已经不在了，请刷新页面再试", en: "The slide to change is no longer there. Refresh the page and try again." },
  "version.missing": { zh: "版本不存在", en: "Version not found" },
  "version.restore": { zh: "恢复失败，请重试", en: "Could not restore, please try again" },
  "page.stale": { zh: "页面在这期间有了新版本，请再试一次", en: "The page got a new version meanwhile. Please try again." },
  "page.busy": { zh: "这个页面正在修改中，请稍等", en: "Someone is editing this page. Please wait." },
  "page.busyBy": { zh: "{name} 正在让 AI 修改，请稍等", en: "{name} is having the AI edit this page. Please wait." },
  "token.name": { zh: "请给令牌起个名字", en: "Give the token a name" },
  "token.limit": { zh: "令牌数量已到上限，请先撤销不用的", en: "You have reached the token limit. Revoke one you no longer use first" },

  // publishing and sharing
  "publish.external": { zh: "公司或部门空间不允许对外分享", en: "External sharing is turned off for the company or department space" },
  "publish.forbidden": { zh: "没有发布的权限", en: "You don't have permission to publish" },
  "publish.manage": { zh: "只有可管理的人能生成对外链接", en: "Only people who can manage this report can create a public link" },
  "share.collaborator": { zh: "协作者无效", en: "Invalid collaborator" },
  "share.visibility": { zh: "可见范围无效", en: "Invalid visibility" },
  "share.forbidden": { zh: "没有添加协作者的权限", en: "You don't have permission to add collaborators" },
  "share.manage": { zh: "只有可管理的人能修改已有协作者的等级", en: "Only people who can manage this report can change an existing collaborator's level" },
  "share.level": { zh: "不能授予高于自己的等级", en: "You can't grant a level higher than your own" },

  // exporting a PDF
  "pdf.failed": {
    zh: "PDF 没有导出来，是 WebDeck 这边出了问题，幻灯片没有变。请再试一次；急用的话，先用「下载」拿到网页文件。如果一直这样，请联系网站管理员",
    en: "The PDF could not be made because of a problem in WebDeck. Your slides are unchanged. Please try again, or choose Download to get them as a web page file for now. If it keeps happening, contact the site's administrator",
  },
  "pdf.slow": {
    zh: "导出 PDF 花的时间太长，已经停下，幻灯片没有变。页数很多或图片很大时会这样。请再试一次，或者先用「下载」拿到网页文件",
    en: "Making the PDF took too long and was stopped. Your slides are unchanged. This can happen with many slides or large pictures. Please try again, or choose Download to get them as a web page file",
  },
  "pdf.connection": { zh: "和 WebDeck 的连接断了，PDF 没有导出来。请检查网络，再试一次", en: "The connection to WebDeck was lost, so the PDF was not made. Check your network and try again" },

  // saving
  "save.refused": { zh: "没有保存：{reason}", en: "Not saved: {reason}" },
  "save.failed": { zh: "这次没有保存，原来的内容没有变。请再试一次；如果一直这样，请联系网站管理员", en: "This was not saved, and your earlier content is unchanged. Please try again. If it keeps happening, contact the site's administrator" },
  "save.unknown": {
    zh: "保存时和数据库的连接断了，不能确定这次有没有保存。请刷新页面看一看，内容没有变就再试一次；如果一直这样，请联系网站管理员",
    en: "The connection to the database broke while saving, so we can't tell whether this was saved. Refresh the page to check, and try again if nothing changed. If it keeps happening, contact the site's administrator",
  },

  // a chat turn
  aborted: { zh: "这次中途停止了，没有保存，请再试一次", en: "This was stopped before it finished, and nothing was saved. Please try again." },
  timeout: { zh: "这次修改太久了，没有保存，请换个简单点的说法再试", en: "This change took too long and was not saved. Try asking for something simpler." },
  "turn.forbidden": { zh: "没有修改权限", en: "You don't have edit access" },
  "turn.request": { zh: "请求失败（{status}）", en: "Request failed ({status})" },
  "turn.connection": { zh: "连接中断", en: "Connection lost" },
  "turn.tooLong": {
    zh: "内容太长了：现在 {n} 字，最多 {max} 字。请删减一些，或把资料存成文件，用左边的加号添加。",
    en: "This is too long: {n} characters, and the limit is {max}. Shorten it, or save the material as a file and add it with the plus button.",
  },
  "turn.internal": {
    zh: "WebDeck 内部出错，没有写成这个页面。请再试一次；如果一直这样，请联系网站管理员",
    en: "WebDeck could not write this page because of an internal error. Try again; if it keeps happening, contact the site's administrator.",
  },
  "turn.material": { zh: "给的材料都没有读出来，所以没有写页面。每份材料的原因写在材料列表里", en: "None of the material could be read, so the page was not written. The reason is given with each source." },

  // the AI
  "ai.unavailable": { zh: "AI 暂时用不了。这不是你的问题，请稍后再试；如果一直这样，请联系网站管理员。", en: "The AI isn't available right now. You did nothing wrong. Please try again later, and contact the site administrator if this keeps happening." },
  "ai.noCredit": { zh: "网站的 AI 额度用完了，请联系网站管理员充值。充值之前再试也不会成功，这不是你的问题", en: "The site's AI credit has run out. Please contact the site administrator to top it up. You did nothing wrong, and trying again before then will not help." },
  "ai.creditShort": { zh: "网站剩下的 AI 额度不够做这一次，请联系网站管理员充值。直接再试不会成功；减少材料或内容后也许可以", en: "The site's remaining AI credit does not cover this request. Please contact the site administrator to top it up. Trying the same again will not help; a request with less material may still work." },
  "ai.queueFull": { zh: "网站正在处理的 AI 请求太多，排了队还没轮到，这次没有完成。这不是你的问题，请过几分钟再试", en: "The site is working on too many AI requests, and this one did not get its turn. You did nothing wrong. Please try again in a few minutes." },
  "ai.stalled": { zh: "AI 一直没有回应，或者写到一半停住了，这次没有完成。这不是你的问题，请过几分钟再试", en: "The AI did not answer, or stopped partway, so this was not finished. You did nothing wrong. Please try again in a few minutes." },
  "ai.timeout": { zh: "AI 到时间还没有写完，这次没有保存。请减少材料或页数，分几次来写", en: "The AI did not finish in the time it had, so nothing was saved. Please use less material or fewer pages, and write it in several steps." },
  "ai.partial": { zh: "前 {n} 页已经写好并存成一版，后面的还没有写。{reason}", en: "The first {n} slides are written and saved, and the rest is still missing. {reason}" },
  // why the rest of "ai.partial" is missing. The reasons below say that nothing was finished or saved, which would contradict it.
  "ai.part.timeout": { zh: "AI 到时间还没有写完，可以接着写", en: "The AI ran out of time and can go on from here" },
  "ai.part.stalled": { zh: "AI 写到一半停住了，没有再回应。这不是你的问题，请过几分钟再继续", en: "The AI stopped partway and did not answer again. You did nothing wrong. Please go on in a few minutes" },
  "ai.part.interrupted": { zh: "和 AI 的连接中途断了。这不是你的问题，现在就可以继续", en: "The connection to the AI dropped partway. You did nothing wrong, and you can go on right away" },
  "ai.part.unreachable": { zh: "连不上 AI。这不是你的问题，请过一会儿再继续", en: "The AI could not be reached. You did nothing wrong. Please go on in a little while" },
  "ai.part.busy": { zh: "现在用 AI 的人太多。这不是你的问题，请过一两分钟再继续", en: "The AI is too busy right now. You did nothing wrong. Please go on in a minute or two" },
  "ai.part.queueFull": { zh: "网站正在处理的 AI 请求太多，排了队还没轮到。这不是你的问题，请过几分钟再继续", en: "The site is working on too many AI requests, and this one did not get its turn. You did nothing wrong. Please go on in a few minutes" },
  "ai.part.noCredit": { zh: "网站的 AI 额度用完了，请联系网站管理员充值。这不是你的问题，充值之后就可以继续", en: "The site's AI credit has run out. Please contact the site administrator to top it up. You did nothing wrong, and you can go on after that" },
  "ai.part.creditShort": { zh: "网站剩下的 AI 额度不够写完，请联系网站管理员充值。这不是你的问题，充值之后就可以继续", en: "The site's remaining AI credit does not cover the rest. Please contact the site administrator to top it up. You did nothing wrong, and you can go on after that" },
  "ai.part.unavailable": { zh: "AI 暂时用不了。这不是你的问题，请稍后再继续；如果一直这样，请联系网站管理员", en: "The AI isn't available right now. You did nothing wrong. Please go on later, and contact the site administrator if this keeps happening" },
  "ai.part.failed": { zh: "AI 出了点问题。这不是你的问题，请过一会儿再继续；如果一直这样，请联系网站管理员", en: "Something went wrong with the AI. You did nothing wrong. Please go on in a little while, and contact the site administrator if this keeps happening" },
  "ai.interrupted": { zh: "和 AI 的连接中途断了，这次没有完成，请再试一次", en: "The connection to the AI dropped before it finished. Please try again." },
  "ai.unreachable": { zh: "连不上 AI，这次没有完成，请过一会儿再试", en: "The AI could not be reached, so this was not finished. Please try again in a little while." },
  "ai.busy": { zh: "现在用 AI 的人太多，这次没有完成，请过一两分钟再试", en: "The AI is too busy right now, so this was not finished. Please try again in a minute or two." },
  "ai.rejected": { zh: "AI 处理不了这次的内容，可能是太长了，请减少文字或文件后再试", en: "The AI could not handle this content; it may be too long. Please try again with less text or fewer files." },
  "ai.tooLong": { zh: "内容太多，AI 一次写不完，请减少内容后再试", en: "This is too much for the AI to finish in one go. Please try again with less content." },
  "ai.refused": { zh: "AI 拒绝了这次请求，请换个说法或换份内容再试", en: "The AI refused this request. Please word it differently or use other content." },
  "ai.failed": { zh: "AI 出了点问题，这次没有完成，请再试一次；如果一直这样，请联系网站管理员", en: "Something went wrong with the AI, so this was not finished. Please try again, and contact the site administrator if this keeps happening." },
  "ai.truncated": { zh: "输出过长被截断，请缩小范围后重试", en: "The answer was too long and was cut off. Please try again with a smaller request." },
  "ai.cutOff": { zh: "AI 写到一半停了，内容不完整，这次没有保存，请再试一次", en: "The AI stopped partway, so the content is incomplete and nothing was saved. Please try again." },
  "ai.badData": { zh: "AI 写的数据格式有误（JSON），这次没有保存，请再试一次", en: "The AI wrote its data in a broken format (JSON), so nothing was saved. Please try again." },
  "ai.noSlides": { zh: "AI 没有输出页面，请再试一次", en: "The AI wrote no slides. Please try again." },
  "ai.incomplete": { zh: "AI 没有写出完整的页面，请再试一次", en: "The AI did not write a complete page. Please try again." },
  "ai.tooBig": {
    zh: "这次要写的内容太多，AI 一次写不完，没有保存。请拆成几次，每次只提一部分",
    en: "This request is too big for the AI to finish in one go, so nothing was saved. Please split it into a few smaller requests.",
  },
  "ai.asked": { zh: "AI 没有写页面，而是回复说：{reply}", en: "The AI did not write the page. It answered instead: {reply}" },
  "translate.failed": { zh: "翻译失败：{reason}", en: "Translation failed: {reason}" },

  // pictures the AI drew
  "image.none": { zh: "图片模型没有返回图片", en: "The image model returned no picture" },
  "image.type": { zh: "不支持的图片类型：{mime}", en: "This type of picture is not supported: {mime}" },
  "image.empty": { zh: "图片是空的", en: "The picture is empty" },
  "image.tooBig": { zh: "图片超过 {n}MB", en: "The picture is over {n} MB" },
  "image.download": { zh: "下载生成的图片失败（{status}）", en: "The picture that was drawn could not be downloaded ({status})" },

  // sending a file
  "upload.failed": { zh: "上传失败", en: "Upload failed" },
  "upload.missing": { zh: "文件没有上传成功，请重试", en: "The file did not arrive. Please try again" },
  "upload.someMissing": { zh: "有文件没有上传成功，请重试", en: "Some files did not arrive. Please upload them again" },
  "upload.name": { zh: "文件没有名字", en: "A file name is required" },
  "upload.empty": { zh: "文件是空的", en: "The file is empty" },
  "upload.tooBig": { zh: "文件超过 {n}MB", en: "The file is over {n} MB" },

  // reading an address
  "url.scheme": { zh: "请输入 http(s) 开头的网址", en: "Enter a URL starting with http(s)" },
  "url.failed": { zh: "抓取失败：{reason}", en: "Fetch failed: {reason}" },
  "url.unopened": { zh: "网址打不开，请检查网址，或稍后再试", en: "the address cannot be opened. Check it, or try again later" },
  "url.slow": { zh: "网页太久没有响应，请稍后再试", en: "the site took too long to answer. Try again later" },
  "url.nothing": { zh: "网址上没有内容，请检查网址", en: "there is nothing at this address. Check it" },
  "url.refused": { zh: "这个网站不让 WebDeck 读取，请把内容存成文件再上传", en: "this site does not let WebDeck read it. Save the content as a file and upload that" },
  "url.down": { zh: "这个网站现在打不开，请稍后再试", en: "this site is not working right now. Try again later" },
  "url.noText": { zh: "网页里没有读到文字", en: "no text was found on the page" },
  "url.private": { zh: "不能抓取内网或本机地址", en: "addresses inside a private network cannot be fetched" },
  "url.redirects": { zh: "跳转次数过多", en: "the address redirects too many times" },
  "url.invalid": { zh: "网址无效", en: "the address is not valid" },
  "url.notHttp": { zh: "只能抓取 http(s) 网址", en: "only http(s) addresses can be fetched" },
  "url.tooBig": { zh: "文件超过 {n}MB", en: "the file is over {n} MB" },

  // reading a file
  "read.failed": { zh: "读取失败：{reason}", en: "Read failed: {reason}" },
  "read.internal": { zh: "WebDeck 没能读完它，请再试一次；如果一直这样，请联系网站管理员", en: "WebDeck could not finish reading it. Please try again. If it keeps happening, contact the site's administrator" },
  "file.password": { zh: "文件有密码保护，请去掉密码后再上传", en: "the file is password-protected. Remove the password and upload it again" },
  "file.unsupported": { zh: "不支持 .{ext} 格式的文件", en: ".{ext} files are not supported" },
  "file.unknownFormat": { zh: "认不出这个文件的格式", en: "this file's format is not recognised" },
  "file.archive": { zh: "不支持压缩包，请解压后上传里面的文件", en: "archives are not supported. Unzip it and upload the files inside" },
  "file.pages": { zh: "不支持这个 .pages 文件，请先导出为 Word 或 PDF 再上传", en: "this .pages file is not supported. Export it as Word or PDF first" },
  "file.key": { zh: "不支持这个 .key 文件，请先导出为 PowerPoint 或 PDF 再上传", en: "this .key file is not supported. Export it as PowerPoint or PDF first" },
  "file.numbers": { zh: "不支持这个 .numbers 文件，请先导出为 Excel 或 CSV 再上传", en: "this .numbers file is not supported. Export it as Excel or CSV first" },
  "file.damaged": { zh: "文件已损坏，读不出文字", en: "the file is damaged and its text cannot be read" },
  "file.word95": { zh: "这是 Word 95 或更早的格式，请另存为 .docx 再上传", en: "this is a Word 95 or older file. Save it as .docx and upload it again" },
  "file.unopened": { zh: "文件打不开，可能已损坏，或者内容和扩展名不符", en: "the file cannot be opened. It may be damaged, or its content may not match its extension" },
  "file.picture": { zh: "图片超过 {n}MB，请压缩后再上传", en: "the picture is over {n} MB. Compress it and upload it again" },
  "file.onlyPictures": { zh: "文件里只有图片或扫描页，没有读出文字", en: "the file holds only pictures or scanned pages, and no text could be read from them" },
  "file.noText": { zh: "文件里没有读到文字", en: "no text was found in the file" },
  "file.drm": { zh: "这本电子书有版权保护（DRM），读不出文字", en: "this e-book is rights-managed (DRM) and its text cannot be read" },

  // why a number or chart the AI wrote was left out; follows "「…」没有采用："
  "value.unsourced": { zh: "没有来源文件，对话里也没有这个数", en: "it has no source file, and the number is not in the conversation" },
  "value.noCard": { zh: "知识库里没有这张已审核的卡片", en: "the knowledge base has no such approved card" },
  "value.noField": { zh: "卡片「{card}」没有 {field} 这一项", en: "the card “{card}” has no {field} field" },
  "value.notOnCard": { zh: "数值不在卡片「{card}」的这一项里", en: "the value is not in that field of the card “{card}”" },
  "value.noFile": { zh: "来源文件不存在", en: "its source file does not exist" },
  "value.noSheet": { zh: "找不到工作表 {sheet}", en: "there is no sheet {sheet}" },
  "value.noCell": { zh: "工作表 {sheet} 没有单元格 {cell}", en: "the sheet {sheet} has no cell {cell}" },
  "value.noPage": { zh: "来源文件没有第 {n} 页", en: "the source file has no page {n}" },
  "value.noQuote": { zh: "引用原文为空", en: "the quoted text is empty" },
  "value.quoteNotFound": { zh: "引用原文不在该页中", en: "the quoted text is not on that page" },
  "value.notInQuote": { zh: "数值不在引用原文中", en: "the value is not in the quoted text" },
  "value.source": { zh: "来源格式不对", en: "its source is malformed" },
  "value.cellSource": { zh: "单元格来源缺少 fileId、sheet 或 cell", en: "its cell source lacks fileId, sheet or cell" },
  "value.quoteSource": { zh: "引用来源缺少 fileId、页码或原文", en: "its quote source lacks fileId, page or quote" },
  "value.cardSource": { zh: "卡片来源缺少 cardId 或 field", en: "its card source lacks cardId or field" },
  "value.formula": { zh: "不支持的公式 {op}", en: "the formula {op} is not supported" },
  "value.formulaOf": { zh: "公式缺少 of 列表", en: "its formula lacks the of list" },
  "value.sourceKind": { zh: "不认识的来源类型 {type}", en: "the source type {type} is unknown" },
  "value.key": { zh: "key 不合法", en: "its key is not valid" },
  "value.type": { zh: "数值不是数字或文字", en: "its value is neither a number nor text" },
  "value.unit": { zh: "单位不是文字", en: "its unit is not text" },
  "value.notObject": { zh: "不是对象", en: "it is not an object" },
  "chart.key": { zh: "图表 key 不合法", en: "the chart's key is not valid" },
  "chart.type": { zh: "不支持的图表类型 {type}", en: "the chart type {type} is not supported" },
  "chart.categories": { zh: "图表分类不是文字列表", en: "the chart's categories are not a list of texts" },
  "chart.series": { zh: "图表系列格式不对", en: "the chart's series are malformed" },
} as const satisfies Record<string, { zh: string; en: string }>;

/** Entries whose two languages name different parameters, or one PARAMS does not list. There are none, or the next line fails the type check and names them. */
type Mismatched = { [C in keyof typeof ERRORS]: (typeof ERRORS)[C] extends { zh: infer Z extends string; en: infer E extends string } ? (Same<Names<Z>, Names<E>> extends true ? ([Names<Z>] extends [ParamName] ? never : C) : C) : never }[keyof typeof ERRORS];
({}) satisfies Record<Mismatched, never>;

export type ErrorCode = keyof typeof ERRORS;
type NamesOf<C extends ErrorCode> = Names<(typeof ERRORS)[C]["zh"]> & ParamName;
export type ParamsOf<C extends ErrorCode> = { [P in NamesOf<C>]: ParamOf<P> };
/** One reason: its code, with the parameters its sentence names. */
export type Message = { [C in ErrorCode]: [NamesOf<C>] extends [never] ? { code: C } : { code: C; params: ParamsOf<C> } }[ErrorCode];

/** What an API of this site answers when something failed. A test asks for `satisfies Refused` wherever `error` is not a fixed word. */
export type Refused = { error: Message | null; [more: string]: unknown };

const MAX_TEXT = 80;
const MAX_REPLY = 600;
const cut = (s: string, max: number) => Array.from(s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, " ").trim()).slice(0, max).join("").trim();
const CLEAN: Record<"text" | "reply" | "token", (s: string) => string> = {
  text: (s) => cut(s, MAX_TEXT) || "?",
  reply: (s) => cut(s, MAX_REPLY) || "?",
  token: (s) => s.replace(/[^\w.+/-]/g, "").slice(0, 40) || "?",
};

const namesIn = (code: ErrorCode) => [...ERRORS[code].zh.matchAll(/\{(\w+)\}/g)].map((m) => m[1] as ParamName);
const kindOf = (name: string) => PARAMS[name as ParamName];

export function msg<C extends ErrorCode>(code: C, ...[params]: [NamesOf<C>] extends [never] ? [] : [params: ParamsOf<C>]): Message {
  if (!params) return { code } as Message;
  const cleaned = Object.entries(params as Record<string, unknown>).map(([name, v]) => {
    const kind = kindOf(name);
    return [name, kind === "number" || kind === "message" ? v : CLEAN[kind](String(v))];
  });
  return { code, params: Object.fromEntries(cleaned) } as Message;
}

const UNKNOWN: Message = { code: "unknown" };
const MAX_NESTED = 3;

/** `v` when it is a message msg() could have made, else null. */
function valid(v: unknown, depth = 0): Message | null {
  if (!v || typeof v !== "object" || depth > MAX_NESTED) return null;
  const { code, params = {} } = v as { code?: unknown; params?: unknown };
  if (typeof code !== "string" || !Object.hasOwn(ERRORS, code) || !params || typeof params !== "object") return null;
  const names = namesIn(code as ErrorCode);
  if (!names.length) return { code } as Message;
  const out: Record<string, unknown> = {};
  for (const name of names) {
    const given = (params as Record<string, unknown>)[name];
    const kind = kindOf(name);
    if (kind === "message") out[name] = valid(given, depth + 1);
    else if (kind === "number") out[name] = typeof given === "number" && Number.isFinite(given) ? given : null;
    else out[name] = typeof given === "string" && CLEAN[kind](given) === given ? given : null;
    if (out[name] === null) return null;
  }
  return { code, params: out } as Message;
}

/** As text, for a database column or an address: the bare code, or JSON when it has parameters. */
export const packMessage = (m: Message): string => ("params" in m ? JSON.stringify(m) : m.code);

function unpack(raw: unknown): Message | null {
  if (typeof raw !== "string") return valid(raw);
  if (!raw.startsWith("{")) return valid({ code: raw });
  try { return valid(JSON.parse(raw)); } catch { return null; }
}

/** What came from outside this program: an API's answer, the browser's storage. Anything but a known message is "unknown". */
export const readMessage = (raw: unknown): Message => unpack(raw) ?? UNKNOWN;

const onlyFixedWords = (m: Message): boolean =>
  !("params" in m) || Object.entries(m.params).every(([name, v]) => (kindOf(name) === "message" ? onlyFixedWords(v as Message) : kindOf(name) === "number"));

/** The query of an address that brings a message to the next page. */
export const errorQuery = (m: Message) => `error=${encodeURIComponent(packMessage(m))}`;
/** The message in ?error=, or null without one. Anyone can write an address, so one that carries words of its own is "unknown". */
export function errorInUrl(raw: string | string[] | undefined): Message | null {
  if (!raw) return null;
  const m = readMessage(raw);
  return onlyFixedWords(m) ? m : UNKNOWN;
}

/** The message an earlier version stored as its Chinese sentence, for rows written before 2026-12-23. Null for anything else, such as a database's own words. */
function fromSentence(s: string, depth = 0): Message | null {
  if (depth > MAX_NESTED) return null;
  for (const code of Object.keys(ERRORS) as ErrorCode[]) {
    const names = namesIn(code);
    if (names.some((n) => kindOf(n) === "text" || kindOf(n) === "reply")) continue;
    const pattern = ERRORS[code].zh.split(/\{\w+\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("([^]+)");
    const found = new RegExp(`^${pattern}$`).exec(s);
    if (!found) continue;
    const params = names.map((name, i) => [name, kindOf(name) === "number" ? Number(found[i + 1]) : kindOf(name) === "message" ? fromSentence(found[i + 1], depth + 1) : found[i + 1]]);
    const m = valid({ code, params: Object.fromEntries(params) });
    if (m) return m;
  }
  return null;
}

/** What a stored `error` says. */
export const storedMessage = (raw: string): Message => unpack(raw) ?? fromSentence(raw) ?? UNKNOWN;

/** The sentence a person reads. What is not a known message reads as "unknown", even when a cast let it through the types. */
export function sentence(lang: Lang, m: Message): string {
  const { code, params } = readMessage(m) as { code: ErrorCode; params?: Record<string, unknown> };
  return ERRORS[code][lang].replace(/\{(\w+)\}/g, (_, name: string) => (kindOf(name) === "message" ? sentence(lang, params![name] as Message) : String(params![name])));
}
