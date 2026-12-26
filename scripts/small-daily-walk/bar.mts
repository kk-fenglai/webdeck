// Temporary: what a person sees of a studio's top bar.
/* eslint-disable @typescript-eslint/no-explicit-any */

/** `slack` is the empty width beside a button's longest line. */
export type Button = { name: string; words: string; lines: number; slack: number; icon: number; whole: boolean; hit: boolean; left: number; right: number; height: number; font: string; padding: string };
export type Bar = { title: { text: string; shown: string; room: number }; buttons: Button[]; within: boolean; apart: boolean; sideways: boolean };

/** The bar's buttons that can be seen, from left to right, and how much of the title is left before the "…", once the letters are drawn in their own font. */
export const readBar = async (page: any): Promise<Bar> => {
  await page.evaluate("globalThis.__name ??= (f) => f"); // tsx writes calls of it into the function below
  return page.evaluate(read);
};
const read = async () => {
  const drawn = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  await drawn();
  await document.fonts.ready;
  await drawn();
  const rectsOf = (node: Node) => { const r = document.createRange(); r.selectNodeContents(node); return [...r.getClientRects()].filter((x) => x.width > 0); };
  const header = document.querySelector("header")!, h1 = header.querySelector("h1")!;
  const buttons = [...header.querySelectorAll<HTMLElement>("a, button")].filter((b) => b.offsetWidth > 0).map((b) => {
    const box = b.getBoundingClientRect(), span = b.querySelector("span"), svg = b.querySelector("svg"), rects = span ? rectsOf(span) : [], on = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
    return {
      name: b.getAttribute("aria-label") ?? "", words: rects.length ? span!.textContent ?? "" : "", lines: new Set(rects.map((r) => Math.round(r.top))).size, slack: rects.length ? Math.round(span!.getBoundingClientRect().width - Math.max(...rects.map((r) => r.width))) : 0, icon: Math.round(svg?.getBoundingClientRect().width ?? 0),
      whole: rects.every((r) => r.left >= box.left && r.right <= box.right && r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5), hit: !!on && b.contains(on),
      left: box.left, right: box.right, height: Math.round(box.height), font: span ? getComputedStyle(span).fontSize : "", padding: getComputedStyle(b).paddingLeft,
    };
  }).sort((a, b) => a.left - b.left);
  const text = h1.textContent ?? "", node = h1.firstChild!, room = h1.parentElement!.getBoundingClientRect().width, range = document.createRange(), style = getComputedStyle(h1);
  const wide = (n: number) => { range.setStart(node, 0); range.setEnd(node, n); return range.getBoundingClientRect().width; };
  const pen = document.createElement("canvas").getContext("2d")!;
  pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  // WebKit measures the letters only up to the "…", so they are measured without it
  const longer = h1.scrollWidth > h1.clientWidth;
  h1.style.textOverflow = "clip"; h1.style.overflow = "visible";
  const cut = wide(text.length) > room + 0.5, dots = cut ? pen.measureText("…").width : 0;
  let shown = 0;
  while (shown < text.length && wide(shown + 1) + dots <= room + 0.5) shown++;
  h1.removeAttribute("style");
  if (longer && !cut) throw new Error(`the title is cut, but measures ${wide(text.length)}px in ${room}px`);
  return {
    title: { text, shown: text.slice(0, shown), room: Math.round(room) }, buttons,
    within: buttons.every((b) => b.left >= 0 && b.right <= innerWidth), apart: buttons.every((b, i) => i === 0 || b.left >= buttons[i - 1].right),
    sideways: document.documentElement.scrollWidth > innerWidth || header.scrollWidth > header.clientWidth,
  };
};
