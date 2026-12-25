// Temporary. same.mts <folder> <folder>: the pictures of both, dot by dot. One that differs is printed from both, and where.
import { readFileSync, readdirSync } from "node:fs";
import { launch } from "./serve.mts";
const [a, b] = process.argv.slice(2);
const names = readdirSync(a).sort();
console.log(`pictures: ${names.length} before, ${readdirSync(b).length} after`);
const browser = await launch("chromium"), page = await browser.newPage();
let same = 0;
for (const name of names) {
  const two = [a, b].map((dir) => readFileSync(`${dir}/${name}`).toString("base64"));
  const r = await page.evaluate(async (both: string[]) => {
    const [x, y] = await Promise.all(both.map(async (d) => { const i = new Image(); i.src = `data:image/png;base64,${d}`; await i.decode(); const c = new OffscreenCanvas(i.width, i.height), g = c.getContext("2d")!; g.drawImage(i, 0, 0); return g.getImageData(0, 0, i.width, i.height); }));
    if (x.width !== y.width || x.height !== y.height) return { n: -1, at: [x.width, x.height, y.width, y.height] };
    let n = 0; const at = [1e9, 1e9, 0, 0];
    for (let i = 0; i < x.data.length; i += 4) if (x.data[i] !== y.data[i] || x.data[i + 1] !== y.data[i + 1] || x.data[i + 2] !== y.data[i + 2]) { n++; const px = (i / 4) % x.width, py = Math.floor(i / 4 / x.width); at[0] = Math.min(at[0], px); at[1] = Math.min(at[1], py); at[2] = Math.max(at[2], px); at[3] = Math.max(at[3], py); }
    return { n, at };
  }, two);
  if (r.n === 0) same++;
  else ["before", "after"].forEach((side, k) => two[k].match(/.{1,4000}/g)!.forEach((d, i) => console.log(`SHOT ${side}-${name.replace(".png", "")} ${i} ${d}`)));
  console.log(`${r.n === 0 ? "same" : "DIFFERENT"} ${name} ${r.n ? JSON.stringify(r) : ""}`);
}
console.log(`the same dot by dot: ${same} of ${names.length}`);
await browser.close();
