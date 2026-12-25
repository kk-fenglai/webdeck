import { spawn, execSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";

const FILE = "apps/web/.env.local", HOST = "100.64.0.1";
execSync("node packages/deck/scripts/gen-runtime.mjs");
let passed = 0, ran = 0;
const check = (name, ok, more) => { ran++; if (ok) passed++; else process.exitCode = 1; console.log(ok ? "ok" : "FAIL", name, more); };
for (const [name, line, refused] of [["not set", "", true], ["empty", "DEV_ORIGINS=\n", true], ["set in .env.local", `DEV_ORIGINS=${HOST}\n`, false]]) {
  writeFileSync(FILE, `AUTH_SECRET=only-for-this-test\n${line}`);
  const env = { ...process.env, NEXT_TELEMETRY_DISABLED: "1" }; delete env.DEV_ORIGINS;
  const server = spawn("npx", ["next", "dev", "-p", "3000"], { cwd: "apps/web", env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let said = ""; for (const s of [server.stdout, server.stderr]) s.on("data", (d) => { said += d; });
  const html = await (async () => { for (let n = 0; n < 90; n++) { try { return await (await fetch("http://localhost:3000/login")).text(); } catch { await new Promise((r) => setTimeout(r, 1000)); } } throw new Error(said); })();
  const script = html.match(/src="(\/_next\/static\/chunks\/[^"]+\.js[^"]*)"/)?.[1];
  const from = async (host) => (await fetch(`http://localhost:3000${script}`, { headers: { origin: `http://${host}:3000` } })).status;
  const got = { script: Boolean(script), listed: await from(HOST), other: await from("100.127.255.255"), local: await from("localhost") };
  check(`DEV_ORIGINS ${name}`, got.script && got.listed === (refused ? 403 : 200) && got.other === 403 && got.local === 200, JSON.stringify(got));
  process.kill(-server.pid); await new Promise((r) => server.on("close", r));
}
rmSync(FILE);
console.log(`dev server: expected 3, ran ${ran}, passed ${passed}`);
if (ran !== 3 || passed !== 3) process.exitCode = 1;
