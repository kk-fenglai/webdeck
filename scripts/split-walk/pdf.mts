// Temporary: reads a PDF back: each address, line of code, mail and model number letter by letter, and whether anything stands past the sides or in the footer.
import { getDocumentProxy } from "unpdf";
import { ALONE, LONG, SHORT, KINDS } from "./decks.mts";
const bare = (s: string) => s.replace(/\s/g, "").toLowerCase();
// beside a table an address does not break and makes its column wider
const TABLE = /example\.com\/w\d|^https:\/\/www\.exam$/;
/** What has to be in the whole deck: each token as often as it was written. `inside` counts tokens that are part of others. */
const KIND = Object.fromEntries(KINDS.map(([k, md]) => [k, md.replace(/```/g, "").trim()]));
export async function letters(name: string, pdf: Uint8Array, foot: number, middle: number) {
  const doc = await getDocumentProxy(new Uint8Array(pdf)), wrong: string[] = [], col = { left: "", right: "" }; let count = 0;
  for (let n = 1; n <= doc.numPages; n++) {
    const p = await doc.getPage(n), v = p.getViewport({ scale: 1 }), k = 1280 / v.width;
    col.left += "¶"; col.right += "¶"; // a theme may write the number of the column at the top of the next sheet
    for (const i of (await p.getTextContent()).items) {
      if (!("str" in i) || !i.str.trim()) continue;
      const x = i.transform[4] * k, right = x + i.width * k, low = 720 - i.transform[5] * k;
      if (low > foot + 1) continue; // the page number and the theme's own footer
      if (low < 62 && /^[\d\s]+$/.test(i.str)) continue; // the page number where a theme has it at the top: it comes last on the page
      if (x < -0.5 || right > 1280.5) wrong.push(`page ${n}: "${i.str.slice(0, 30)}" goes from ${Math.round(x)} to ${Math.round(right)}`);
      if (x < middle && right > middle + 1 && !/^where/i.test(i.str) && !TABLE.test(bare(i.str))) wrong.push(`page ${n}: "${i.str.slice(0, 30)}" reaches into the other column, to ${Math.round(right)}`);
      col[x < middle ? "left" : "right"] += bare(i.str); count += bare(i.str).length;
    }
  }
  let tokens = 0, chars = 0;
  for (const side of ["left", "right"] as const) {
    let at = 0;
    for (const s of [...SHORT, ...LONG]) for (const t of s.tokens[side]) {
      const want = s.md && KIND[t] !== undefined ? bare(KIND[t].replace(/`/g, "").replace(/^- /, "")) : bare(t), hit = new RegExp([...want].map((c) => c.replace(/[^\w]/g, "\\$&")).join("(?:¶[^¶]{0,6}?)?")).exec(col[side]), found = hit ? hit.index : -1;
      tokens++; chars += want.length;
      if (found < 0) { wrong.push(`${s.name}: not whole, letter by letter: ${t.slice(0, 60)}`); continue; }
      // taken out, so the same one written twice has to be there twice
      col[side] = `${col[side].slice(0, found)}|${col[side].slice(found + hit![0].length)}`; at = found;
    }
    void at;
  }
  console.log(`${name}: ${doc.numPages} pages for ${ALONE.length + SHORT.length + LONG.length} slides, ${tokens} long lines and words of ${chars} letters read back, ${count} letters in all`);
  return { wrong, pages: doc.numPages };
}
