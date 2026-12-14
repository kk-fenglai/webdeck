// Builds a deck with @webdeck/deck, the same builder the web app uses (the CLI lacks the proposal chips).
// A sibling <name>.data.json (DeckData) next to the input is passed as report data when present.
//   npx tsx scripts/build-deck.ts in.md out.html
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { buildDeck } from "../packages/deck/src/index.ts";
import { themeCss } from "../packages/deck/src/theme-css.ts";

const [input, output] = process.argv.slice(2);
const dataFile = input.replace(/\.md$/, ".data.json");
const data = dataFile !== input && existsSync(dataFile) ? JSON.parse(readFileSync(dataFile, "utf8")) : undefined;
writeFileSync(output, buildDeck(readFileSync(input, "utf8"), { brand: { primary: "#1f3a2e", secondary: "#c9a961" }, data, themeCss }).html);
