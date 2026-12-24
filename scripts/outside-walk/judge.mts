// Temporary: what a mail or a group message may hold, written without the site's own code.
export const SITE = process.env.SITE ?? "http://localhost:3000";
/** What outsiders typed: harmless marks that show at once when they are taken for more than text. */
export const OUTSIDE = '<b>MARK</b> <a href="https://outside.example.com">MARK</a>\r\n# **MARK** [MARK](https://outside.example.com) ![MARK](https://outside.example.com/a.png) <@all> @所有人 <font color="warning">MARK</font> `MARK`';
export const SHORT = "<b>MARK</b>";

export type Sent = { host: string; path: string; status: number; errcode?: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any

/** What is wrong with a group message, or nothing. */
export function wrongInMessage({ host, body, errcode }: Sent): string[] {
  const wrong: string[] = [], text: string = body?.markdown?.content ?? body?.markdown?.text ?? "", title: string = body?.markdown?.title ?? "";
  if (errcode !== 0) wrong.push(`answered ${errcode}`);
  if (Object.keys(body ?? {}).sort().join() !== "markdown,msgtype") wrong.push("holds more than one Markdown text");
  if (!text.includes("MARK")) wrong.push("lacks the words themselves");
  for (const [, to] of text.matchAll(/\]\(([^)]*)\)/g)) if (!to.startsWith(`${SITE}/`)) wrong.push(`links to ${to}`);
  const more = `${text}\n${title}`.match(/<@|<font|<a\b|<b>|\*\*MARK|`|!\[|https?:\/\/outside|@所有人|@all|\n# /);
  if (more) wrong.push(`has ${more[0].trim()}`);
  if (host === "oapi.dingtalk.com" && !/^WebDeck (提醒：|测试消息$)/.test(title)) wrong.push(`is titled ${title}`);
  return wrong;
}

/** What is wrong with a mail as a browser drew it, or nothing. */
export function wrongInMail(mail: { subject: string }, drawn: { text: string; links: string[]; tags: string[] }, links: number, mark = true): string[] {
  const wrong: string[] = [];
  if (/[\r\n]/.test(mail.subject)) wrong.push("a subject of several lines");
  if (mark && !drawn.text.includes(SHORT)) wrong.push("lacks the words as they were typed");
  if (drawn.links.length !== links || drawn.links.some((l) => !l.startsWith(`${SITE}/`))) wrong.push(`links: ${drawn.links.join(" ")}`);
  if (drawn.tags.length) wrong.push(`has ${drawn.tags.join(" ")}`);
  return wrong;
}
/** Runs in the browser: elements that exist only when what was typed is taken for HTML. */
export const MADE_OF_MARKS = `[...document.querySelectorAll("b,font,a[href*='outside.example.com'],img[src*='outside.example.com']")].filter((e) => !/^(B|FONT)$/.test(e.tagName) || e.textContent === "MARK").map((e) => e.outerHTML.slice(0, 120))`;
