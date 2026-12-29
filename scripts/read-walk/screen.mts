import type { Page } from "playwright-core";
type Check = (name: string, ok: boolean, more?: unknown) => void;
/** Checks that the whole sentence can be seen: nothing cut off, inside the window, nothing to scroll sideways. */
export function reader(page: Page, check: Check, lang: string, view: string) {
  return async (what: string, words: string, shot: string) => {
    const said = page.getByText(words, { exact: false }).first();
    await said.waitFor().catch(() => {});
    check(`${lang} ${view}: the person reads ${what}`, await said.isVisible(), await page.locator("body").innerText());
    const seen = await said.evaluate((e, words) => {
      e.scrollIntoView({ block: "center" });
      const node = [...e.childNodes].find((n) => n.textContent!.includes(words)) ?? e, range = document.createRange();
      range.selectNodeContents(node);
      const lines = [...range.getClientRects()].filter((r) => r.width > 0);
      return { ok: lines.length > 0 && document.documentElement.scrollWidth <= innerWidth && lines.every((l) => l.left >= 0 && l.right <= innerWidth && l.top >= 0 && l.bottom <= innerHeight && [l.left + 2, l.right - 2].every((x) => e.contains(document.elementFromPoint(x, (l.top + l.bottom) / 2)))), lines: lines.map((l) => [l.left, l.top, l.right, l.bottom].map(Math.round)) };
    }, words).catch((e) => ({ ok: false, lines: String(e).slice(0, 300) }));
    check(`${lang} ${view}: all of it is on the screen: ${what}`, seen.ok, seen);
    const jpg = await page.screenshot({ type: "jpeg", quality: 75 });
    console.log(jpg.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${shot} ${i} ${d}`).join("\n"));
  };
}
