// Temporary: measures slides where they stand. Runs in the page, or in the studio's frame.
/** Of slide `n`, counted from 1: how wide its columns, pictures and charts are, of 1280, and what is wrong with its letters. */
export function measure({ n, print, table, phone }: { n: number; print?: boolean; table?: boolean; phone?: boolean }) {
  const all = [...document.querySelectorAll<HTMLElement>(".slide")].filter((s) => +s.dataset.index! === n), origin = all.find((s) => !s.matches(".wd-page"))!, sheets = all.filter((s) => s.offsetHeight);
  const wrong = new Set<string>(), g = document.createRange(), media: number[] = [], columns: number[][] = [], cols = (s: HTMLElement) => [...s.querySelectorAll<HTMLElement>(":scope > .col")], letters = (e: Element) => [...e.childNodes].map((c) => c.textContent).join("").replace(/\s/g, "");
  if (!sheets.length) return { wrong: ["it is not there"], media, columns, sheets: 0 };
  for (const [k, s] of sheets.entries()) {
    const S = s.getBoundingClientRect(), z = S.width / s.offsetWidth, foot = S.top + (720 - (parseFloat(getComputedStyle(s).getPropertyValue("--wd-foot")) || 46)) * z, seen: { block: Element; what: string; r: DOMRect }[] = [];
    columns.push(cols(s).filter((c) => getComputedStyle(c).visibility !== "hidden").map((c) => c.offsetWidth));
    for (const e of s.querySelectorAll("img,svg")) { const r = e.getBoundingClientRect(); if (!r.width) continue; media.push(r.width / z); seen.push({ block: e, what: "a picture", r: new DOMRect(r.x + 2, r.y + 2, r.width - 4, r.height - 4) }); if (r.left < S.left - 1 || r.right > S.right + 1) wrong.add("a picture or chart passes the side"); if (print && r.bottom > foot + 20) wrong.add("a picture or chart ends below the foot"); }
    for (const pre of s.querySelectorAll("pre")) { const side = pre.scrollWidth - pre.clientWidth, down = pre.scrollHeight - pre.clientHeight; if (phone ? side < 1 : side > 1) wrong.add(phone ? "on a phone the code does not scroll in its box" : `${side} pixels of the code are hidden at the side`); if (down > 1) wrong.add(`${down} pixels of the code are hidden below`); }
    for (const c of cols(s)) {
      const C = c.getBoundingClientRect(), walk = document.createTreeWalker(c, 4);
      if (!table && C.right > S.right + 1) wrong.add("a column passes the side");
      for (let t: any; (t = walk.nextNode()); ) {
        const e: Element = t.parentElement, pre = e.closest("pre"), P = pre?.getBoundingClientRect();
        if (!t.data.trim() || e.closest("svg,.notes") || getComputedStyle(e).visibility === "hidden") continue;
        if (!pre) for (const m of t.data.matchAll(/(?<!\S)[A-Za-z]{2,14}(?!\S)/g)) { g.setStart(t, m.index); g.setEnd(t, m.index + m[0].length); if (new Set([...g.getClientRects()].filter((r) => r.width > 0.5).map((r) => Math.round(r.top))).size > 1) wrong.add(`the word "${m[0]}" is cut`); }
        for (let i = 0; i < t.data.length; i++) {
          if (!t.data[i].trim()) continue;
          g.setStart(t, i); g.setEnd(t, i + 1);
          const r = g.getBoundingClientRect(), where = () => `"${t.data.slice(Math.max(0, i - 8), i + 8)}"`, right = Math.min(S.right, C.right, P?.right ?? 1e9);
          if (!r.width || !r.height) wrong.add(`${where()} has no size`);
          else if (!(phone && pre) && !table && (r.left < Math.max(C.left, P?.left ?? 0) - 1 || r.right > right + 1)) wrong.add(`${where()} stands outside its column or its box`);
          else if (print && (r.bottom > foot + 1.5 || r.top < S.top - 1)) wrong.add(`sheet ${k + 1}: ${where()} ends at ${Math.round((r.bottom - S.top) / z)}, the foot is at ${Math.round((foot - S.top) / z)}`);
          else if (P && (r.bottom > P.bottom + 1 || r.top < P.top - 1)) wrong.add(`${where()} stands above or below its box`);
        }
        g.selectNodeContents(t);
        for (const r of g.getClientRects()) if (r.width > 1) seen.push({ block: e.closest("li,p,h1,h2,h3,h4,td,th,pre") ?? e, what: t.data.trim().slice(0, 16), r: new DOMRect(r.x + 1, r.y + r.height * 0.2, r.width - 2, r.height * 0.6) });
      }
    }
    seen.forEach((a, i) => { const b = seen.slice(i + 1).find((b) => a.block !== b.block && !a.block.contains(b.block) && !b.block.contains(a.block) && !(phone && (a.block.closest("pre") || b.block.closest("pre"))) && a.r.left < b.r.right && b.r.left < a.r.right && a.r.top < b.r.bottom && b.r.top < a.r.bottom); if (b) wrong.add(`"${a.what}" and "${b.what}" are on top of each other`); });
    // presented, all of a long slide can be scrolled to
    if (!print && getComputedStyle(s).overflowY !== "visible") { const low = Math.max(...seen.map((x) => x.r.bottom)); if (low > S.top + (s.scrollHeight - s.scrollTop) * z + 1) wrong.add("the end of it cannot be scrolled to"); }
  }
  if (print) cols(origin).forEach((c, i) => { const now = sheets.map((s) => (cols(s)[i] ? letters(cols(s)[i]) : "")).join(""), want = letters(c); if (table && i ? !want.split(/(?=[zm]\d)/).slice(1).every((x) => now.includes(x)) : now !== want) wrong.add(`column ${i + 1}: ${now.length} letters on paper, ${want.length} on the slide`); });
  return { wrong: [...wrong], media, columns, sheets: sheets.length };
}
