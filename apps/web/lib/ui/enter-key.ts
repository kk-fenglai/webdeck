/**
 * On desktop, Enter sends; Shift+Enter, and Enter while an input method is composing (Chinese, Japanese…), stay in the text.
 * On phones, Enter always inserts a newline so users tap the Send button instead.
 * keyCode 229 covers browsers that end composition before this keydown fires.
 */
export function sendsOnEnter(e: { key: string; shiftKey: boolean; keyCode: number; nativeEvent: { isComposing: boolean } }, opts?: { phone?: boolean }): boolean {
  if (opts?.phone) return false;
  return e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229;
}
