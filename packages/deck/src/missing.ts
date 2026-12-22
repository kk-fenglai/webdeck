import type { DeckValue } from "./data";
import { esc } from "./html";
import type { Words } from "./words";

/**
 * The marks for numbers a page has no value for. The people who work on the page see each one's name, or its key when it
 * has none; `readers` see the name when it is in the page's language, and never a key.
 */
export function missingMarks(keys: string[], values: Record<string, DeckValue> | undefined, w: Words, readers: boolean, attrs = ""): string {
  const names = keys.map((key) => {
    const label = values && Object.hasOwn(values, key) ? values[key].label?.trim() : "";
    const name = label && label !== key ? label : "";
    return readers ? (w.reads(name) ? name : "") : name || key;
  });
  // data-wd-missing tells a name from the key that pages published earlier have in its place
  return [...new Set(names)].map((name) => `<span class="wd-todo"${readers ? " data-wd-missing" : ""}${attrs}>${w.missing}${name && w.colon + esc(name)}</span>`).join(" ");
}
