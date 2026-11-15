// Builds a deck with @webdeck/deck, the same builder the web app uses (the CLI lacks the proposal chips).
//   npx tsx scripts/build-deck.ts in.md out.html
import { readFileSync, writeFileSync } from "node:fs";
import { buildDeck } from "../packages/deck/src/index.ts";

const [input, output] = process.argv.slice(2);
writeFileSync(output, buildDeck(readFileSync(input, "utf8"), { brand: { primary: "#1f3a2e", secondary: "#c9a961" } }).html);
