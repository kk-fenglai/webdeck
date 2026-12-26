// Makes one file of the program that reads uploaded files (lib/extract/reader.ts). It runs in a process that may open no
// other file. `npm run dev` and `npm run build` call this first.
import { mkdirSync, renameSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const web = fileURLToPath(new URL("..", import.meta.url));

export async function buildReader(to = join(web, ".reader/reader.cjs")) {
  mkdirSync(dirname(to), { recursive: true });
  const made = `${to}.${process.pid}`;
  await build({
    entryPoints: [join(web, "lib/extract/reader.ts")], outfile: made, tsconfig: join(web, "tsconfig.json"),
    bundle: true, platform: "node", format: "cjs", target: "node22", minify: true, logLevel: "warning",
    // PDFs are read by the site itself, so their reader is left out
    external: ["./pdf"],
  });
  renameSync(made, to); // whole or not at all, also when two run at once
  return to;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await buildReader();
