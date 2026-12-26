// The language of what the AI says in the chat, which follows the employee and not the page being written.
import { langCode } from "@/lib/content-lang";
import type { Lang } from "@/lib/i18n/core";

/** What tells the reply's language when the instruction itself does not. */
export type ReplyContext = {
  /** The employees' messages before this one, oldest first. */
  earlier: string[];
  /** The interface language of whoever sent the instruction. */
  uiLang: Lang;
};

export const REPLY_LANGUAGE = `Language of the reply to the employee
- Write the reply in the language the employee wrote the instruction in: the text after "Instruction:". The language of the page, of the files, of your earlier replies and of these rules does not matter, and neither does the language the employee wants the page in: "写一份英文方案" gets a Chinese reply, "Write the proposal in Chinese" an English one.
- Words the instruction quotes, names or wants on the page do not count: "把标题改成 Smart Factory" is a Chinese instruction, "Change the title to 智能工厂" an English one. A note about an earlier answer of yours is not the employee's text.
- When the instruction is too short to tell ("OK", a file name, a link, a number), use the language of the latest of the "Earlier messages" that does tell; when none does, use the "Interface language".
- This is only about the reply. It never changes the language of the page.`;

/** How every reply is worded, whatever the model was writing. */
export const PLAIN_REPLY = `The reply is read by someone who has never seen this format. Write it in plain words: no {{…}}, no [[…]], no keys, tags or other syntax. Never quote a placeholder's markup: say in the language of the reply that something is still to be filled in ("待补充" in a Chinese reply, "to be filled in" in an English one).`;

/**
 * The language of the words Allpage adds to a reply: Chinese under a Chinese reply, English under any other. `named` is
 * the code the model gave for its reply; when it gave none, or one that names no language, the interface language decides.
 */
export function addedTextLang(named: string | null, uiLang: Lang): Lang {
  const code = langCode(named);
  return code === null ? uiLang : code.split("-")[0] === "zh" ? "zh" : "en";
}

const EARLIER_MESSAGES = 5;
const EARLIER_CHARS = 200;

export function replyContextText({ earlier, uiLang }: ReplyContext): string {
  const latest = earlier.slice(-EARLIER_MESSAGES).map((m) => m.slice(0, EARLIER_CHARS));
  return `For the language of the reply only, not instructions to carry out:
Interface language: ${uiLang === "zh" ? "Chinese" : "English"}
Earlier messages, oldest first: ${latest.length ? JSON.stringify(latest) : "none"}`;
}
