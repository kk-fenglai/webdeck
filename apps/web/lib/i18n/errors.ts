// Every reason Allpage gives a person, by code. A code and its parameters are thrown, answered by an API, stored and put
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
  /** Names of columns in someone's file. */
  columns: "names",
  /** Ids of projects. */
  decks: "names",
  /** Another entry of this list. */
  reason: "message",
} as const;
type ParamName = keyof typeof PARAMS;
type ParamOf<P extends ParamName> = (typeof PARAMS)[P] extends "number" ? number : (typeof PARAMS)[P] extends "message" ? Message : (typeof PARAMS)[P] extends "names" ? string[] : string;

type Names<S extends string> = S extends `${string}{${infer P}}${infer Rest}` ? P | Names<Rest> : never;
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
/** Reasons that follow a "…: {reason}" entry start in lower case in English. */
export const ERRORS = {
  unknown: { zh: "出了点问题，没有记下具体原因。请再试一次；如果一直这样，请联系网站管理员", en: "Something went wrong, and the exact reason was not recorded. Please try again. If it keeps happening, contact the site's administrator" },
  forbidden: { zh: "没有权限", en: "You don't have permission" },
  unauthorized: { zh: "登录已过期，请重新登录", en: "You have been signed out. Please sign in again" },
  "invite.closed": { zh: "这个邀请已经被接受或撤回了，刚才的操作没有执行。", en: "This invitation was already accepted or withdrawn, so nothing was changed." },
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
  "slides.changed": { zh: "这份幻灯片刚在别处改过，这一步没有执行。请先看一下最新的内容，再做一次。", en: "These slides were just changed somewhere else, so nothing was done. Look at the latest slides first, then do this again." },
  "slides.outdated": { zh: "这个页面打开得太久，已经不能保存。请先复制你的修改，再刷新页面", en: "This page has been open too long to save. Copy your changes first, then refresh the page" },
  "value.changed": { zh: "这个数字刚在别处改过，你填的还没有保存。", en: "This number was just changed somewhere else. What you typed is not saved." },
  "project.delete": { zh: "删除失败，请重试", en: "Could not delete, please try again" },
  "version.missing": { zh: "版本不存在", en: "Version not found" },
  "version.restore": { zh: "恢复失败，请重试", en: "Could not restore, please try again" },
  "page.stale": { zh: "页面在这期间有了新版本，请再试一次", en: "The page got a new version meanwhile. Please try again." },
  "page.busy": { zh: "这个页面正在修改中，请稍等", en: "Someone is editing this page. Please wait." },
  "page.busyBy": { zh: "{name} 正在让 AI 修改，请稍等", en: "{name} is having the AI edit this page. Please wait." },
  "token.name": { zh: "请给令牌起个名字", en: "Give the token a name" },
  "token.limit": { zh: "令牌数量已到上限，请先撤销不用的", en: "You have reached the token limit. Revoke one you no longer use first" },
  "app.disconnect": { zh: "没能断开，请重试", en: "Could not disconnect, please try again" },

  // what one account may use (lib/account-limits); they name no number and no plan
  "balance.low": {
    zh: "余额不够，Allpage 的 AI 写不了。请到「[设置 → 余额](/settings/balance)」充值，再试一次。你也可以让自己的 AI 写好网页，[免费粘贴进来](/pages/import)。",
    en: "Your balance is too low for Allpage's AI to write. Add money under [Settings → Balance](/settings/balance), then try again. You can also have your own AI write the page and [paste it in for free](/pages/import).",
  },
  "limit.pages": { zh: "今天不能再新建了，请明天再试。", en: "You can't create any more pages today. Please try again tomorrow." },
  "limit.generations": { zh: "Allpage 现在不能再为你写新网页，请过一会儿再试。", en: "Allpage can't write another page for you right now. Please try again later." },
  "limit.topups": { zh: "现在不能再打开付款页，请过一会儿再试。", en: "You can't open another payment page right now. Please try again later." },

  // publishing and sharing
  "publish.external": { zh: "公司或部门空间不允许对外分享", en: "External sharing is turned off for the company or department space" },
  "link.revoked": { zh: "链接已撤回", en: "Link revoked" },
  "publish.forbidden": { zh: "没有发布的权限", en: "You don't have permission to publish" },
  "publish.manage": { zh: "只有可管理的人能生成对外链接", en: "Only people who can manage this report can create a public link" },
  "expiry.past": { zh: "有效期不能早于今天", en: "Choose today or a later date" },
  "share.collaborator": { zh: "协作者无效", en: "Invalid collaborator" },
  "share.visibility": { zh: "可见范围无效", en: "Invalid visibility" },
  "share.forbidden": { zh: "没有添加协作者的权限", en: "You don't have permission to add collaborators" },
  "share.manage": { zh: "只有可管理的人能修改已有协作者的等级", en: "Only people who can manage this report can change an existing collaborator's level" },
  "share.level": { zh: "不能授予高于自己的等级", en: "You can't grant a level higher than your own" },

  // group robots
  "robot.wecom": { zh: "没有添加：这不是企业微信群机器人的地址。正确的地址以 https://qyapi.weixin.qq.com/ 开头。请回到群机器人那里重新复制，并确认类型选对了", en: "Not added: this is not the address of a WeCom group bot. The right one starts with https://qyapi.weixin.qq.com/. Copy it again from the group bot, and check that you chose the right type" },
  "robot.dingtalk": { zh: "没有添加：这不是钉钉群机器人的地址。正确的地址以 https://oapi.dingtalk.com/ 开头。请回到群机器人那里重新复制，并确认类型选对了", en: "Not added: this is not the address of a DingTalk group bot. The right one starts with https://oapi.dingtalk.com/. Copy it again from the group bot, and check that you chose the right type" },

  // why an alert did not go out, in the record of alerts; which reason says which is in lib/alert-reasons.ts. The two of robots also follow a test message
  "robot.address": { zh: "这个群机器人不能用了。请添加它的人或管理员在群里新建一个，再到「个人账号」换掉旧的", en: "This group bot no longer works. Whoever added it, or an admin, can create a new one in the group and replace the old one under My account" },
  "robot.refused": { zh: "钉钉拒收了。请在钉钉把这个机器人的安全设置改成只选「自定义关键词」，填 Allpage", en: "DingTalk refused it. In DingTalk, set this bot's security to “custom keyword” only and enter Allpage" },
  "alert.notSent": { zh: "没有发出去，你不用处理", en: "Not sent. Nothing you need to do" },
  "alert.unsure": { zh: "不确定有没有送到，你不用处理", en: "We can't tell whether it arrived. Nothing you need to do" },
  "alert.failed": { zh: "发送失败", en: "Send failed" },
  "alert.tooMany": { zh: "一小时内提醒太多，没有发送", en: "Not sent: too many alerts within an hour" },
  "alert.merged": { zh: "刚提醒过，没有再发", en: "Not sent again: you were alerted a short while ago" },

  // a finished page, pasted or uploaded
  "html.document": {
    zh: "这不是一个完整的网页。代码要从 <!DOCTYPE html> 或 <html> 开始，到 </html> 结束。可以让你的 AI 重新给一份完整的 HTML 文件。",
    en: "This is not a complete web page. The code has to start with <!DOCTYPE html> or <html> and end with </html>. Ask your AI for the complete HTML file.",
  },
  "html.long": {
    zh: "这个网页太大了，最多 {max} 个字符。通常是因为图片直接写在了文件里。请让你的 AI 用小一点的图片，再试一次。",
    en: "This page is too large: the limit is {max} characters. Pictures written into the file are the usual reason. Ask your AI to use smaller ones, then try again.",
  },

  // exporting a PDF
  "pdf.failed": {
    zh: "PDF 没有导出来，是 Allpage 这边出了问题，幻灯片没有变。请再试一次；急用的话，先用「下载」拿到网页文件。如果一直这样，请联系网站管理员",
    en: "The PDF could not be made because of a problem in Allpage. Your slides are unchanged. Please try again, or choose Download to get them as a web page file for now. If it keeps happening, contact the site's administrator",
  },
  "pdf.slow": {
    zh: "导出 PDF 花的时间太长，已经停下，幻灯片没有变。页数很多或图片很大时会这样。请再试一次，或者先用「下载」拿到网页文件",
    en: "Making the PDF took too long and was stopped. Your slides are unchanged. This can happen with many slides or large pictures. Please try again, or choose Download to get them as a web page file",
  },
  "pdf.connection": { zh: "和 Allpage 的连接断了，PDF 没有导出来。请检查网络，再试一次", en: "The connection to Allpage was lost, so the PDF was not made. Check your network and try again" },

  // saving
  "save.refused": { zh: "没有保存：{reason}", en: "Not saved: {reason}" },
  "save.failed": { zh: "这次没有保存，原来的内容没有变。请再试一次；如果一直这样，请联系网站管理员", en: "This was not saved, and your earlier content is unchanged. Please try again. If it keeps happening, contact the site's administrator" },
  "save.unknown": {
    zh: "没有收到保存结果，不能确定这次有没有保存。请先复制你刚填的内容，再刷新页面看一看，内容没有变就再试一次；如果一直这样，请联系网站管理员",
    en: "We didn't hear back, so we can't tell whether this was saved. Copy what you just entered, then refresh the page to check, and try again if nothing changed. If it keeps happening, contact the site's administrator",
  },

  // the same for a step nothing was typed for
  "step.unknown": {
    zh: "没有收到结果，不能确定这一步有没有做成。请刷新页面看一看，没有变就再试一次；如果一直这样，请联系网站管理员",
    en: "We didn't hear back, so we can't tell whether this was done. Refresh the page to check, and try again if nothing changed. If it keeps happening, contact the site's administrator",
  },
  "token.unknown": {
    zh: "没有收到结果，不能确定令牌有没有生成。请刷新页面看一看：列表里有它，就先撤销，再生成一个新的，因为令牌的内容只显示一次",
    en: "We didn't hear back, so we can't tell whether the token was made. Refresh the page: if it is in the list, revoke it and generate a new one, because a token is shown only once",
  },

  // a form that was open in two places
  "form.changed": { zh: "这里刚在别处改过，和你改的是同一栏，所以还没有保存。你填的都还在，请选一下留哪个：", en: "Someone changed the same fields somewhere else, so nothing is saved yet. What you entered is still here. Choose which to keep:" },
  "form.outdated": { zh: "这个页面打开得太久，已经不能保存，这次没有改动任何内容。请先复制你填的内容，再刷新页面", en: "This page has been open too long to save, and nothing was changed. Copy what you entered first, then refresh the page" },
  "form.unanswered": { zh: "没有收到保存结果。你填的还在这里，请检查网络，再点一次保存", en: "We didn't hear back about this save. What you entered is still here. Check your network and save again" },
  "company.unnamed": { zh: "请填写公司名称", en: "Enter the company name" },
  "minutes.invalid": { zh: "请填写分钟数，0 或更大", en: "Enter a number of minutes, 0 or more" },
  "minutes.tooMany": { zh: "最多 {n} 分钟（一年）", en: "At most {n} minutes (one year)" },
  "card.missing": { zh: "这张产品卡片已经不在了，可能被删除或重新抽取了。请先复制你填的内容，再刷新页面", en: "This product card is gone. It was probably deleted or extracted again. Copy what you entered first, then refresh the page" },
  "term.exists": { zh: "术语表里已经有「{name}」了，所以还没有保存。", en: "“{name}” is already in the glossary, so nothing is saved yet." },

  // a chat turn
  aborted: { zh: "这次中途停止了，没有保存，请再试一次", en: "This was stopped before it finished, and nothing was saved. Please try again." },
  timeout: { zh: "这次修改太久了，没有保存，请换个简单点的说法再试", en: "This change took too long and was not saved. Try asking for something simpler." },
  "turn.forbidden": { zh: "没有修改权限", en: "You don't have edit access" },
  "turn.stopOther": { zh: "不能停止别人发起的修改", en: "You can't stop a turn started by someone else" },
  "turn.request": { zh: "请求失败（{status}）", en: "Request failed ({status})" },
  "turn.connection": { zh: "连接中断", en: "Connection lost" },
  "turn.tooLong": {
    zh: "内容太长了：现在 {n} 字，最多 {max} 字。请删减一些，或把资料存成文件，用左边的加号添加。",
    en: "This is too long: {n} characters, and the limit is {max}. Shorten it, or save the material as a file and add it with the plus button.",
  },
  "turn.internal": {
    zh: "Allpage 内部出错，没有写成这个页面。请再试一次；如果一直这样，请联系网站管理员",
    en: "Allpage could not write this page because of an internal error. Try again; if it keeps happening, contact the site's administrator.",
  },
  "turn.material": { zh: "给的材料都没有读出来，所以没有写页面。每份材料的原因写在材料列表里", en: "None of the material could be read, so the page was not written. The reason is given with each source." },

  // the AI
  // the site's own problem, and nothing else (describeAiError); the owner's words, so they name no reason
  "ai.unavailable": { zh: "目前官网有问题，请联系技术支持", en: "There's a problem with our website right now. Please contact technical support." },
  // what that reads as once the AI works again (saidNow)
  "ai.unfinished": { zh: "上次没有完成，请再试一次", en: "This didn't finish last time. Please try again." },
  "ai.interrupted": { zh: "和 AI 的连接中途断了，这次没有完成，请再试一次", en: "The connection to the AI dropped before it finished. Please try again." },
  "ai.unreachable": { zh: "连不上 AI，这次没有完成，请过一会儿再试", en: "The AI could not be reached, so this was not finished. Please try again in a little while." },
  "ai.slow": { zh: "AI 用的时间太长，已经停下，这次没有完成。请再试一次；如果一直这样，请减少内容后再试", en: "The AI took too long and was stopped, so this was not finished. Please try again, and if it keeps happening, try with less content." },
  "ai.busy": { zh: "现在用 AI 的人太多，这次没有完成，请过一两分钟再试", en: "The AI is too busy right now, so this was not finished. Please try again in a minute or two." },
  "ai.rejected": { zh: "AI 处理不了这次的内容，可能是太长了，请减少文字或文件后再试", en: "The AI could not handle this content; it may be too long. Please try again with less text or fewer files." },
  "ai.tooLong": { zh: "内容太多，AI 一次写不完，请减少内容后再试", en: "This is too much for the AI to finish in one go. Please try again with less content." },
  "ai.refused": { zh: "AI 拒绝了这次请求，请换个说法或换份内容再试", en: "The AI refused this request. Please word it differently or use other content." },
  // refused without saying whether it was the content or the site, so it blames neither
  "ai.notAllowed": { zh: "请改一下内容再试。如果还是不行，请联系技术支持。", en: "Please change the content and try again. If it still doesn't work, please contact technical support." },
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
  // of several languages; the page names those that are left
  "translate.unfinished": { zh: "没有全部翻译完：{reason}", en: "Not everything was translated: {reason}" },

  // pictures the AI drew
  "image.none": { zh: "图片模型没有返回图片", en: "The image model returned no picture" },
  "image.type": { zh: "不支持的图片类型：{mime}", en: "This type of picture is not supported: {mime}" },
  "image.empty": { zh: "图片是空的", en: "The picture is empty" },
  "image.tooBig": { zh: "图片超过 {n}MB", en: "The picture is over {n} MB" },
  "image.download": { zh: "下载生成的图片失败（{status}）", en: "The picture that was drawn could not be downloaded ({status})" },

  // sending a file
  "upload.failed": { zh: "上传失败", en: "Upload failed" },
  "upload.missing": { zh: "文件没有上传成功，请重试", en: "The file did not arrive. Please try again" },
  "upload.none": { zh: "请先选择文件", en: "Choose a file first" },
  "upload.unanswered": { zh: "没有收到结果，不能确定有没有收到。请刷新页面，资料列表里没有它，再重新上传", en: "We didn't hear back, so we can't tell whether this file arrived. Refresh the page, and upload it again only if it isn't in the list" },
  "upload.full": { zh: "这次已经收了 {n} 个文件，不能再加了", en: "This upload already has {n} files, so no more can be added" },
  "upload.expired": { zh: "这个链接已经过期。回到你的 AI 应用，让它给一个新链接", en: "This link has expired. Go back to your AI app and ask it for a new link" },
  "upload.ended": { zh: "AI 应用的连接已经断开。请重新连接 Allpage，再要一个新链接", en: "The AI app is no longer connected. Connect Allpage again and ask for a new link" },
  "upload.otherAccount": { zh: "现在登录的是另一个账号。请刷新页面", en: "You are signed in with a different account now. Refresh the page" },
  "upload.wait": { zh: "试的次数太多。请等 {n} 分钟再传", en: "Too many tries. Wait {n} min and add it again" },
  "upload.unsure": { zh: "没有收到结果，不确定有没有收到这个文件", en: "We didn't hear back, so we can't tell whether this file arrived" },
  "upload.name": { zh: "文件没有名字", en: "A file name is required" },
  "upload.empty": { zh: "文件是空的", en: "The file is empty" },
  "upload.tooBig": { zh: "文件超过 {n}MB", en: "The file is over {n} MB" },

  // reading an address
  "url.scheme": { zh: "请输入 http(s) 开头的网址", en: "Enter a URL starting with http(s)" },
  "url.failed": { zh: "抓取失败：{reason}", en: "Fetch failed: {reason}" },
  "url.unopened": { zh: "网址打不开，请检查网址，或稍后再试", en: "the address cannot be opened. Check it, or try again later" },
  "url.slow": { zh: "网页太久没有响应，请稍后再试", en: "the site took too long to answer. Try again later" },
  "url.nothing": { zh: "网址上没有内容，请检查网址", en: "there is nothing at this address. Check it" },
  "url.refused": { zh: "这个网站不让 Allpage 读取，请把内容存成文件再上传", en: "this site does not let Allpage read it. Save the content as a file and upload that" },
  "url.down": { zh: "这个网站现在打不开，请稍后再试", en: "this site is not working right now. Try again later" },
  "url.noText": { zh: "网页里没有读到文字", en: "no text was found on the page" },
  "url.private": { zh: "不能抓取内网或本机地址", en: "addresses inside a private network cannot be fetched" },
  "url.redirects": { zh: "跳转次数过多", en: "the address redirects too many times" },
  "url.invalid": { zh: "网址无效", en: "the address is not valid" },
  "url.notHttp": { zh: "只能抓取 http(s) 网址", en: "only http(s) addresses can be fetched" },
  "url.tooBig": { zh: "文件超过 {n}MB", en: "the file is over {n} MB" },

  // reading a file
  "read.failed": { zh: "读取失败：{reason}", en: "Read failed: {reason}" },
  "read.internal": { zh: "Allpage 没能读完它，请再试一次；如果一直这样，请联系网站管理员", en: "Allpage could not finish reading it. Please try again. If it keeps happening, contact the site's administrator" },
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
  "file.tooMuch": { zh: "文件内容太多，读不了。请删掉不用的工作表或图片，或分成几份再上传", en: "the file holds too much to read. Remove sheets or pictures you don't need, or split it into several files" },
  "file.tooSlow": { zh: "文件读得太久，已停下。请分成几份再上传；表格也可以另存为 CSV", en: "reading the file took too long, so it was stopped. Split it into several files; a spreadsheet can also be saved as CSV" },
  "file.notStarted": { zh: "Allpage 这边出了问题，这份文件没有读成。文件没有坏，请过几分钟再上传；如果一直这样，请联系网站管理员", en: "this file was not read because of a problem in Allpage. The file itself is not the problem. Upload it again in a few minutes. If it keeps happening, contact the site's administrator" },
  "file.readersBusy": { zh: "现在读文件的人多，请过几分钟再上传", en: "many files are being read right now. Upload it again in a few minutes" },
  "file.picture": { zh: "图片超过 {n}MB，请压缩后再上传", en: "the picture is over {n} MB. Compress it and upload it again" },
  "file.onlyPictures": { zh: "文件里只有图片或扫描页，没有读出文字", en: "the file holds only pictures or scanned pages, and no text could be read from them" },
  "file.noText": { zh: "文件里没有读到文字", en: "no text was found in the file" },
  "file.tooManyCells": { zh: "表格超过 {max} 个单元格，放不下，请拆分后再上传", en: "the spreadsheet has over {max} cells and does not fit. Split it and upload again" },
  "file.drm": { zh: "这本电子书有版权保护（DRM），读不出文字", en: "this e-book is rights-managed (DRM) and its text cannot be read" },

  // what a file's product cards were made without (kept with the file, which was read)
  "cards.skipped": { zh: "这些列像内部信息，没有收进产品卡片：{columns}", en: "These columns look internal and were left out of the product cards: {columns}" },
  "cards.noModel": { zh: "有 {n} 行没有型号，没有收进产品卡片。请补上型号后重新上传。", en: "Rows without a model number were left out of the product cards: {n}. Fill in their model numbers and upload the file again." },
  "cards.skippedAndNoModel": {
    zh: "有 {n} 行没有型号，没有收进产品卡片。请补上型号后重新上传。另外，这些列像内部信息，也没有收进产品卡片：{columns}",
    en: "Rows without a model number were left out of the product cards: {n}. Fill in their model numbers and upload the file again. These columns also look internal and were left out: {columns}",
  },
  "cards.adding": { zh: "正在把这些列加进产品卡片：{columns}", en: "These columns are being added to the product cards: {columns}" },

  // kept with an attached file that was read: the projects that include its internal columns (lib/slides/internal-choice.ts)
  "source.internalFor": { zh: "这些工程把文件里的内部列交给 AI：{decks}", en: "These projects give the file's internal columns to the AI: {decks}" },
  "source.busy": { zh: "AI 正在写，已经读过这个文件了。等它写完再移除", en: "The AI is writing and has already read this file. Remove it when the AI has finished" },
  "source.remove": { zh: "没有移除，AI 还会读到这个文件。请再试一次", en: "The file was not removed, and the AI can still read it. Please try again" },
  "source.gone": { zh: "有文件已经从素材里移除，所以没有发给 AI。剩下的内容还在输入框里，确认后再发一次", en: "A file has been removed from the sources, so nothing was sent to the AI. The rest is still in the box: check it and send it again" },
  "source.tooLong": { zh: "「{name}」放不下，材料合计超出上限，没有开始写", en: "“{name}” does not fit within the total material limit, so nothing was started" },
  "source.choice": { zh: "没有记住你的选择，请再试一次", en: "Your choice was not saved. Please try again" },

  // why a number or chart the AI wrote was left out; follows "「…」没有采用："
  "value.unsourced": { zh: "没有来源文件，对话里也没有这个数", en: "it has no source file, and the number is not in the conversation" },
  "value.noCard": { zh: "知识库里没有这张已审核的卡片", en: "the knowledge base has no such approved card" },
  "value.noField": { zh: "卡片「{card}」没有 {field} 这一项", en: "the card “{card}” has no {field} field" },
  "value.notOnCard": { zh: "数值不在卡片「{card}」的这一项里", en: "the value is not in that field of the card “{card}”" },
  "value.noFile": { zh: "来源文件不存在", en: "its source file does not exist" },
  "value.noSheet": { zh: "找不到工作表 {sheet}", en: "there is no sheet {sheet}" },
  "value.noCell": { zh: "工作表 {sheet} 没有单元格 {cell}", en: "the sheet {sheet} has no cell {cell}" },
  "value.withheld": { zh: "这一列像内部信息，没有交给 AI。需要的话点「带上」。", en: "this column looks internal, so it was not given to the AI. If you need it, click “Include”." },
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
/** The entries that say nobody knows whether something was done. */
export const UNSURE = ["save.unknown", "step.unknown", "token.unknown", "form.unanswered", "upload.unanswered", "upload.unsure"] as const satisfies readonly ErrorCode[];
export type Unsure = (typeof UNSURE)[number];
export const isUnsure = (m: Message | null) => (UNSURE as readonly string[]).includes(m?.code ?? "");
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

/** A name as a message keeps it: one line, cut to length. */
export const cleanText = CLEAN.text;
const isNames = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.every((s) => typeof s === "string" && cleanText(s) === s);

const namesIn = (code: ErrorCode) => [...ERRORS[code].zh.matchAll(/\{(\w+)\}/g)].map((m) => m[1] as ParamName);
const kindOf = (name: string) => PARAMS[name as ParamName];

export function msg<C extends ErrorCode>(code: C, ...[params]: [NamesOf<C>] extends [never] ? [] : [params: ParamsOf<C>]): Message {
  if (!params) return { code } as Message;
  const cleaned = Object.entries(params as Record<string, unknown>).map(([name, v]) => {
    const kind = kindOf(name);
    return [name, kind === "number" || kind === "message" ? v : kind === "names" ? (v as string[]).map(cleanText) : CLEAN[kind](String(v))];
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
    else if (kind === "names") out[name] = isNames(given) ? given : null;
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

/** The AI cannot be used because of the site itself. Told apart from every other failure here alone. */
export const SITE_PROBLEM = msg("ai.unavailable");
export const isSiteProblem = (m: Message | null) => m?.code === SITE_PROBLEM.code;
/** "down": the last call was refused for the site's own reason, and the next one may work. "unconfigured": no call can be made at all. */
export type AiState = "ok" | "down" | "unconfigured";

/** A failure that was kept, as it reads now: once the AI works, the site's problem is over and what failed can be done again. */
export function saidNow<M extends Message | null>(m: M, ai: AiState): M | Message {
  if (!m || ai !== "ok") return m;
  if (isSiteProblem(m)) return msg("ai.unfinished");
  return "params" in m && "reason" in m.params ? ({ ...m, params: { ...m.params, reason: saidNow(m.params.reason as Message, ai) } } as Message) : m;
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
    if (names.some((n) => kindOf(n) === "text" || kindOf(n) === "reply" || kindOf(n) === "names")) continue;
    const pattern = ERRORS[code].zh.split(/\{\w+\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("([^]+)");
    const found = new RegExp(`^${pattern}$`).exec(s);
    if (!found) continue;
    const params = names.map((name, i) => [name, kindOf(name) === "number" ? Number(found[i + 1]) : kindOf(name) === "message" ? fromSentence(found[i + 1], depth + 1) : found[i + 1]]);
    const m = valid({ code, params: Object.fromEntries(params) });
    if (m) return m;
  }
  return null;
}

/** What a stored `error` says. A sentence from an earlier version calls the product by its former name. */
export const storedMessage = (raw: string): Message => unpack(raw) ?? fromSentence(raw.replaceAll("WebDeck", "Allpage")) ?? UNKNOWN;

/** A link in an entry above, as "[words](/address)". */
const LINK = /\[([^\]]+)\]\((\/[\w/-]*)\)/;

/**
 * The sentence a person reads, in parts: words, and links with their address (components/said.tsx draws them). What is not
 * a known message reads as "unknown", even when a cast let it through the types. A link is only ever one written above:
 * parameters are filled in afterwards.
 */
export function sentenceParts(lang: Lang, m: Message): { words: string; href?: string }[] {
  const { code, params } = readMessage(m) as { code: ErrorCode; params?: Record<string, unknown> };
  const filled = (s: string) => s.replace(/\{(\w+)\}/g, (_, name: string) => (kindOf(name) === "message" ? sentence(lang, params![name] as Message)
    : kindOf(name) === "names" ? (params![name] as string[]).join(lang === "zh" ? "、" : ", ") : String(params![name])));
  // words, a link's words, its address, words, …
  const pieces = ERRORS[code][lang].split(LINK);
  return pieces.flatMap((s, i) => (i % 3 === 2 ? [] : [{ words: filled(s), ...(i % 3 === 1 ? { href: pieces[i + 1] } : {}) }]));
}

/** The same as plain text, for whatever cannot show a link. */
export const sentence = (lang: Lang, m: Message): string => sentenceParts(lang, m).map((p) => p.words).join("");
