// Builds a deck with @webdeck/deck, the same builder the web app uses (the CLI lacks the proposal chips).
// A sibling <name>.data.json (DeckData) next to the input is passed as report data when present; its file ids are shown as names.
//   npx tsx scripts/build-deck.ts in.md out.html
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { buildDeck, type DeckData } from "../packages/deck/src/index.ts";
import { themeCss } from "../packages/deck/src/theme-css.ts";

const [input, output] = process.argv.slice(2);
const dataFile = input.replace(/\.md$/, ".data.json");
const data: DeckData | undefined = dataFile !== input && existsSync(dataFile) ? JSON.parse(readFileSync(dataFile, "utf8")) : undefined;
const fileNames = Object.fromEntries(Object.values(data?.values ?? {}).flatMap((v) => (v.source && "fileId" in v.source ? [[v.source.fileId, v.source.fileId]] : [])));
writeFileSync(output, buildDeck(readFileSync(input, "utf8"), { for: "studio", brand: { primary: "#1f3a2e", secondary: "#c9a961" }, data, fileNames, themeCss }).html);
