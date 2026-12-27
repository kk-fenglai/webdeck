// The home page over HTTP while the database answers, is stopped, and is paused; and how long the driver of the live site waits for silence.
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt");
const [box] = process.argv.slice(2), side = process.env.SIDE!;
const session = `authjs.session-token=${await encode({ token: { sub: "two" }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" })}`;
const asks = { "signed out": "lang=en", "signed in, language chosen": `lang=en; ${session}`, "signed in, no language cookie": session };
async function ask(state: string, wait: number) {
  await Promise.all(Object.entries(asks).map(async ([who, cookie]) => {
    const start = Date.now();
    const said = await fetch("http://localhost:3000/", { headers: { cookie, "accept-language": "en" }, signal: AbortSignal.timeout(wait) }).then(async (r) => {
      const html = await r.text();
      return `${r.status} workspace=${html.includes('href="/home"')} sign-in=${/>Sign in</.test(html)} image-tag=${/<link rel="preload" as="image"/.test(html)} image-in-Link-header=${/as="?image/.test(r.headers.get("link") ?? "")}`;
    }, (e) => `no answer (${e.name})`);
    console.log(`${side} | ${state} | ${who} | ${said} | ${Date.now() - start} ms`);
  }));
}
await ask("database answers", 20_000);
await ask("database answers, again", 20_000);
execFileSync("docker", ["pause", box]);
await ask("database silent", 60_000);
execFileSync("docker", ["unpause", box]);
execFileSync("docker", ["stop", box]);
await ask("database gone", 20_000);
if (side === "after") {
  const silent = createServer(() => {}); silent.requestTimeout = 0; silent.timeout = 0;
  await new Promise<void>((r) => silent.listen(4444, r));
  const { neon, neonConfig } = web("@neondatabase/serverless");
  neonConfig.fetchEndpoint = "http://localhost:4444/sql";
  const start = Date.now();
  await neon("postgres://u:p@silent.example.com/d")`select 1`.catch((e: Error & { sourceError?: { cause?: { code?: string } } }) => console.log("neon gave up:", e.name, e.sourceError?.cause?.code));
  console.log(`neon over HTTP, connected but silent: ${Date.now() - start} ms`);
}
process.exit(0);
