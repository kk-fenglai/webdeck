// The speed check of verify-fit-free.ts in the browser named by ENGINE. Firefox does not know isMobile.
import { createRequire } from "node:module"; import { quick } from "./verify-fit-free.ts";
const pw = createRequire(new URL("../apps/web/package.json", import.meta.url))("playwright-core") as typeof import("playwright-core"), engine = process.env.ENGINE as "firefox", b = await pw[engine].launch();
const as = engine === "firefox" ? { newPage: (o: object) => b.newPage({ ...o, isMobile: undefined }) } : b, wrong = await quick(as as never);
console.log(wrong.map((w) => "   " + w).join("\n") || "N nothing wrong"); await b.close(); process.exit(wrong.length ? 3 : 0);
