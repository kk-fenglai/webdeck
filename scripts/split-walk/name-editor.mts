// Temporary: the whole notice in the real studio.  name-editor.mts <browser> <folder build.mjs wrote>   OLD=1: the runtime before
import { writeFileSync } from "node:fs";
import { check, done } from "./lib.mts";
import { browser, open, said } from "./studio.mts";
const old = !!process.env.OLD, address = `https://www.example.com/catalogue_2027/${"anodised_aluminium_".repeat(6)}HX250.pdf`;
const table = `| 型号 | 图纸 | 单价 |\n|---|---|---|\n| HX-200 | 见附件 | US$1.20 |\n| HX-250 | ${address} | US$1.68 |\n| HX-300 | 见附件 | US$2.10 |`;
for (const size of ["desktop", "phone"] as const) for (const lang of ["zh", "en"] as const) for (const [name, c] of [["plain", ""], ["centred", "<!-- .class: center -->\n\n"]] as const) {
  const p = await open(["<!-- .class: cover -->\n\n# HX 系列", `${c}## HX 系列报价\n\n${table}`, "## 联系我们\n\nsales@example.com"].join("\n\n---\n\n"), { size, lang });
  const s = await said(p), who = old ? "型号 图纸 单价" : "HX-250…";
  const want = lang === "zh" ? `第 2 页太宽：放映时和 PDF 里，「${who}」的左右两边都会被切掉。请改短，或分成几行。` : `Slide 2 is too wide. When presenting and in the PDF, "${who}" is cut off at the sides. Shorten it or break it into lines.`;
  check(`${size} ${lang} ${name}`, s === want, s); if (size === "desktop") console.log(`N ${old ? "before" : "now"} ${lang} ${name}: ${s}`);
  if (lang === "zh") {
    await p.getByRole("button", { name: s }).click(); // leads to the slide
    if (size === "desktop") { await p.getByRole("group", { name: "预览方式" }).getByRole("button").first().click({ timeout: 3000 }).catch(() => console.log("no view switch by that name")); }
    await p.waitForTimeout(1200); writeFileSync(`/tmp/shots/${process.argv[2]}-${size}-${name}-${old ? "before" : "now"}.png`, await p.screenshot());
  }
  await p.close();
}
await browser.close(); done(8);
