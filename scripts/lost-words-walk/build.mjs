// Temporary. build.mjs <folder>: the real slides studio as one page for a browser. The router and the server's actions are stand-ins (studio.tsx, stand-ins.ts);
// everything else is the app's own code and styles.
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, "../.."), web = resolve(root, "apps/web");
const require = createRequire(resolve(root, "package.json"));
const out = resolve(process.argv[2]);
mkdirSync(out, { recursive: true });

const standIns = { name: "stand-ins", setup(b) {
  b.onResolve({ filter: /^next\/(navigation|link|image)$|^@\/app\/.*actions$/ }, () => ({ path: resolve(here, "stand-ins.ts") }));
} };
await require("esbuild").build({
  entryPoints: [resolve(here, "studio.tsx")], outfile: resolve(out, "studio.js"), bundle: true, format: "iife", jsx: "automatic", target: "es2022", logLevel: "error",
  tsconfig: resolve(web, "tsconfig.json"), define: { "process.env.NODE_ENV": '"production"' }, plugins: [standIns],
  nodePaths: [resolve(root, "node_modules")],
});

const { compile } = await import(require.resolve("@tailwindcss/node").replace(/index\.js$/, "index.mjs"));
const { Scanner } = require("@tailwindcss/oxide");
const css = await compile(readFileSync(resolve(web, "app/globals.css"), "utf8"), { base: resolve(web, "app"), onDependency() {} });
const words = new Scanner({ sources: [{ base: resolve(web, "components"), pattern: "**/*.tsx", negated: false }] }).scan();
writeFileSync(resolve(out, "studio.css"), css.build(words));
