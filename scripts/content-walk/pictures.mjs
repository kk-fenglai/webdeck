// Writes the pictures worth looking at into the log, small, in lines of base64: SHOT <name> <text>.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { W } from "./lib.mjs";
const { createCanvas, loadImage } = createRequire(new URL("../../apps/web/package.json", import.meta.url))("@napi-rs/canvas");
const LIST = { site: ["shots-new/update.png", "shots-new/watermark.png", "shots-new/studio-web.png", "shots-old/studio-web.png", "shots-new/studio-present.png", "shots-new/home.png", "shots-old/home.png", "shots-new/print.pdf"], engines: ["shots-new/chart-desktop.png", "shots-new/chart-phone.png", "shots-new/chartNoPhone-desktop.png", "shots-new/chartNoPhone-phone.png", "export-new.pdf", "export-old.pdf", "export-slow-first.pdf"] }[process.argv[2]];
for (const file of LIST) {
  if (!existsSync(`${W}/${file}`)) { console.log("no picture", file); continue; }
  let bytes = readFileSync(`${W}/${file}`), name = file;
  if (file.endsWith(".png")) { const i = await loadImage(bytes), k = Math.min(1, 1000 / i.width), c = createCanvas(Math.round(i.width * k), Math.round(i.height * k)); c.getContext("2d").drawImage(i, 0, 0, c.width, c.height); bytes = c.toBuffer("image/webp", 70); name = file.replace(/png$/, "webp"); }
  for (const line of bytes.toString("base64").match(/.{1,4000}/g)) console.log(`SHOT ${name} ${line}`);
}
process.removeAllListeners("exit");
