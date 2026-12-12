export type Edit = { find: string; replace: string };

export type ApplyResult =
  | { ok: true; html: string }
  | { ok: false; reason: "missing" | "ambiguous" | "empty"; index: number };

export function applyEdits(html: string, edits: Edit[]): ApplyResult {
  let current = html;
  for (let index = 0; index < edits.length; index++) {
    const { find, replace } = edits[index];
    if (find === "") return { ok: false, reason: "empty", index };
    const first = current.indexOf(find);
    if (first === -1) return { ok: false, reason: "missing", index };
    if (current.indexOf(find, first + 1) !== -1) return { ok: false, reason: "ambiguous", index };
    current = current.slice(0, first) + replace + current.slice(first + find.length);
  }
  return { ok: true, html: current };
}

export function extractDocument(output: string): string | null {
  const start = output.search(/<!doctype html|<html/i);
  if (start === -1) return null;
  const end = output.toLowerCase().lastIndexOf("</html>");
  if (end === -1 || end < start) return null;
  return output.slice(start, end + "</html>".length).trim();
}
