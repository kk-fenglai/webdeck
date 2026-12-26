// Temporary: what the real studio says and shows of slides with long code and addresses.  editor.mts <browser> <folder build.mjs wrote>
import { writeFileSync } from "node:fs";
import { check, done } from "./lib.mts";
import { fence, line, many, PIC, point, split, url } from "./decks.mts";
import { measure } from "./measure.mts";
import { browser, frame, open, said, shown } from "./studio.mts";
const engine = process.argv[2], out = process.env.OUT, deck = (...s: string[]) => ["<!-- .class: cover -->\n\n# Terms", ...s, "## Thank you\n\nsales@example.com"].join("\n\n---\n\n");
const ONE = split(PIC, fence([line(1)])), ADDRESS = split(PIC, `- ${url()}`), HIGH = split(PIC, fence(many(14, line))), TABLE = split("| Model | Certification | Specification | Incoterm | Quantity |\n|---|---|---|---|---|\n| HX_200_ANODISED_ALUMINIUM_CARTONS | EN_IEC_61000_6_3_CERTIFICATE | 1200x800x640mm | FOB-Ningbo | 5000pcs/month |", "- Everything is inspected");
for (const size of ["desktop", "phone"] as const) for (const lang of ["zh", "en"] as const) {
  const says = async (md: string) => { const p = await open(deck(split(PIC, "- one"), md), { size, lang }), s = await said(p); await p.close(); return s; };
  const a = await says(ONE), u = await says(ADDRESS), h = await says(HIGH), w = await says(TABLE);
  check(`${size} ${lang}: a long line of code beside a picture: nothing is said`, a === "", a);
  check(`${size} ${lang}: a long address beside a picture: nothing is said`, u === "", u);
  check(`${size} ${lang}: too much code: it does not fit, and it is not too wide`, (lang === "zh" ? /^第 3 页放不下/ : /^Slide 3 (does not|doesn.t) fit/).test(h) && !/太宽|wide/.test(h), h);
  check(`${size} ${lang}: a table that is too wide is still said to be`, (lang === "zh" ? /第 3 页太宽/ : /Slide 3 is too wide/).test(w), w);
  console.log(`${size} ${lang}: ${JSON.stringify([h, w])}`);
}
for (const size of ["desktop", "phone"] as const) {
  const p = await open(deck(split(PIC, "- one"), ONE, ADDRESS, HIGH), { size, lang: "en" }); await said(p);
  for (const view of ["page", "slide"] as const) {
    if (view === "slide") { await p.getByRole("group", { name: "Preview mode" }).getByRole("button").first().click(); await p.waitForFunction(() => (document.querySelector("iframe")?.contentWindow as any)?.webdeck?.mode === "present"); await p.waitForTimeout(700); }
    const f = frame(p), at = async (n: number) => { await f.evaluate((n) => (window as any).webdeck.go(n), n); if (view === "slide") await shown(p, n); else await p.waitForTimeout(900); const phone = view === "page" && (await f.evaluate(() => innerWidth < 760)); return f.evaluate(measure, { n, phone: phone && n !== 2 && n !== 4 }); };
    const alone = await at(2);
    for (const [n, name] of [[3, "code"], [4, "address"], [5, "much-code"]] as const) {
      const m = await at(n), bad = [...m.wrong]; if (Math.abs(m.media[0] - alone.media[0]) > 2) bad.push(`the picture is ${m.media[0]} wide, and ${alone.media[0]} alone`);
      check(`${size}, ${view} view: ${name}: the picture is as wide as alone, and every letter stands in its column`, !bad.length, bad.slice(0, 4));
      if (out) writeFileSync(`${out}/studio-${engine}-${size}-${view}-${name}.png`, await p.screenshot());
    }
    console.log(`${size}, ${view} view: the picture alone is ${Math.round(alone.media[0])} wide`);
  }
  await p.close();
}
await browser.close(); void point;
done(16 + 12);
