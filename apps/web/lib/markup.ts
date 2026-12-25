// The text of the mails and group messages Allpage sends. What is put into mailHtml`…` or robotText`…` stays text, unless it
// is a piece made here; sendEmail and postRobot take nothing else, so a string put together by hand fails the type check.
import type { OwnUrl } from "@/lib/urls";

/** Finished text of one format. Only the functions below make one: the class itself is not exported. */
class Markup<Format extends string> {
  declare protected readonly format: Format;
  constructor(readonly source: string) {}
}
export type MailHtml = Markup<"mail">;
export type RobotText = Markup<"robot">;

type Value<Format extends string> = string | number | Markup<Format> | Markup<Format>[];

function template<Format extends string>(escape: (s: string) => string, insideLink: RegExp) {
  const put = (v: Value<Format>): string => (Array.isArray(v) ? v.map(put).join("") : v instanceof Markup ? v.source : escape(String(v)));
  return (fixed: TemplateStringsArray, ...values: Value<Format>[]) => new Markup<Format>(fixed.reduce((before, part, i) => {
    if (insideLink.test(before)) throw new Error("no value may stand inside a tag or an address: use mailLink or robotLink");
    return before + put(values[i - 1]) + part;
  }));
}

/** On one line: for a mail's subject, and for each line of plain text. */
export const oneLine = (s: string) => s.replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").trim();

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITIES[c]);
export const mailHtml = template<"mail">(escapeHtml, /<[^>]*$/);
/** A link in a mail: to Allpage itself, never to an address someone typed. */
export const mailLink = (to: OwnUrl, style: string, label: string): MailHtml => new Markup(`<a href="${escapeHtml(to)}" style="${escapeHtml(style)}">${escapeHtml(label)}</a>`);

const ZERO_WIDTH_SPACE = "\u200B";
const fullWidth = (s: string) => s.replace(/[!-~]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0));
/**
 * Neither service documents a way to escape its Markdown, so the characters that format, link or mention become their
 * full-width twins, and an address is broken by a space nobody sees. Emails, file names and ordinary punctuation stay.
 */
const plainInRobot = (s: string) => oneLine(s)
  .replace(/[[\]<>*`~\\]|&(?=#?\w+;)|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])|(?<![\w.+-])@|@(?![\w-]+\.\w)/gu, fullWidth)
  .replace(/[\w.+-]+@[\w.-]+|:(?=\/\/)|(?<=[\p{L}\p{N}])\.(?=\p{L}{2})/gu, (found) => (found.length > 1 ? found : found + ZERO_WIDTH_SPACE));
export const robotText = template<"robot">(plainInRobot, /\]\([^)]*$/);
export const robotLink = (to: OwnUrl, label: string): RobotText => new Markup(`[${plainInRobot(label)}](${to})`);
