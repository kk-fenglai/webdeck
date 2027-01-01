// Blocks Vercel production deployments when docs/legal/*.md still contain unfilled placeholders or draft notes.
//
//   npm run check:legal -w web    runs unconditionally
//
// `postbuild` runs it with --in-vercel-production, so local builds and preview deployments stay unaffected.
import { findAllLegalGaps, formatLegalGaps } from "../lib/legal.ts";

if (process.argv.includes("--in-vercel-production") && process.env.VERCEL_ENV !== "production") {
  console.log("· not a Vercel production build, skipping the legal check");
  process.exit(0);
}

const dirIndex = process.argv.indexOf("--dir");
const dir = dirIndex >= 0 ? process.argv[dirIndex + 1] : undefined;

const gaps = findAllLegalGaps(dir);
if (gaps.length > 0) {
  console.error(`✗ ${formatLegalGaps(gaps)}`);
  process.exitCode = 1;
} else {
  console.log("✓ legal documents have no unfilled placeholders or draft notes");
}
