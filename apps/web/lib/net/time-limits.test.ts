// Nothing on the server may wait for another service without end: lint refuses a request or a client made by oneself, the
// types refuse one without a limit, and the file store gives up on a store that takes no connection.
import "../connector/test-env";
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { connect } from "node:net";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { z } from "zod";
import { streamText, structured } from "../ai/client";
import { renderPdf } from "../slides/pdf";
import { fetchWithin } from "./fetch-within";

const web = fileURLToPath(new URL("../..", import.meta.url));
const eslint = new ESLint({ cwd: web, overrideConfigFile: "lint-rules.config.mjs", allowInlineConfig: false });
const refusedIn = async (filePath: string, code: string) => (await eslint.lintText(code, { filePath }))[0]?.messages.map((m) => m.message).join("\n") ?? "";

test("lint refuses a request without a limit in the server's code, and says what to use", async () => {
  for (const code of [
    "await fetch(url);", 'await fetch("https://api.example.com");', 'await fetch("//api.example.com/x");', "await fetch(`${base}/x`);",
    "globalThis.fetch(url);", 'globalThis["fetch"](url);', "const { fetch: f } = globalThis;", "const f = fetch;", "new WebSocket(url);",
    "// eslint-disable-next-line\nawait fetch(url);",
  ]) for (const file of ["app/api/new/route.ts", "lib/new.ts", "components/new.tsx", "proxy.ts"]) assert.match(await refusedIn(file, code), /^Use fetchWithin/, `${file}: ${code}`);
});

test("lint refuses a client of another service made outside the file that sets its limits", async () => {
  for (const [code, use] of [
    ['import https from "node:https";', "fetchWithin"], ['import { request } from "http";', "fetchWithin"], ['const { get } = require("https");', "fetchWithin"], ['import { request } from "undici";', "fetchWithin"],
    ['import OpenAI from "openai";', "structured"], ['import { Resend } from "resend";', "sendEmail"], ['export { Resend } from "resend";', "sendEmail"],
    ['const { S3Client } = await import("@aws-sdk/client-s3");', "putObject"], ['import { Pool } from "pg";', "db"], ['import { chromium } from "playwright-core";', "renderPdf"],
  ]) for (const file of ["app/api/new/route.ts", "lib/new.ts", "lib/new-client.ts"]) assert.match(await refusedIn(file, code), new RegExp(`^Use ${use}`), `${file}: ${code}`);
});

test("lint lets the browser ask Allpage itself, and types be named", async () => {
  for (const [file, code] of [
    ["components/new.tsx", '"use client";\nfetch(url);'], ["lib/new-client.ts", "fetch(url);"], ["components/new.ts", "fetch(`/api/pages/${id}/lock`);"],
    ["lib/new.ts", 'import type OpenAI from "openai";'], ["lib/new.ts", "type F = typeof fetch;"], ["lib/new.ts", "const fetch = (u: string) => u; fetch(url);"],
  ]) assert.equal(await refusedIn(file, code), "", `${file}: ${code}`);
});

void (() => {
  // @ts-expect-error a request without a limit
  void fetchWithin("https://api.example.com", {}, async (r) => r.status);
  // @ts-expect-error a signal of one's own would take the place of the limit
  void fetchWithin(1000, "https://api.example.com", { signal: null }, async (r) => r.status);
  // @ts-expect-error a question to the AI that nothing stops
  void structured(z.object({}), { name: "x", system: "", user: "", maxTokens: 1 });
  // @ts-expect-error the same, answered bit by bit
  void streamText({ system: "", messages: [], maxTokens: 1 });
  // @ts-expect-error a PDF that nothing stops
  void renderPdf("", async () => null);
});

test("a file store that takes no connection is given up after three tries of 10 seconds", { timeout: 10_000 }, async () => {
  // It listens and never accepts: when its queue is full, the kernel leaves every further connection unanswered.
  const deaf = spawn(process.execPath, ["-e", `const s = require("node:net").createServer().listen({ port: 0, host: "127.0.0.1", backlog: 1 }, () => {
    require("node:fs").writeSync(1, String(s.address().port)); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); })`], { stdio: ["ignore", "pipe", "inherit"] });
  const port = Number(await new Promise((r) => deaf.stdout.once("data", r)));
  const queue = Array.from({ length: 4 }, () => connect(port, "127.0.0.1").on("error", () => {}));
  await new Promise((r) => setTimeout(r, 200));
  Object.assign(process.env, { S3_BUCKET: "b", S3_ENDPOINT: `http://127.0.0.1:${port}`, S3_ACCESS_KEY_ID: "a", S3_SECRET_ACCESS_KEY: "b" });
  const { putObject } = await import("../storage");
  const real = setTimeout, waited: number[] = [];
  mock.method(globalThis, "setTimeout", (run: () => void, ms = 0) => { waited.push(ms); return real(run, ms / 50); });
  try {
    await assert.rejects(putObject("k", new Uint8Array(1)), { name: "TimeoutError" });
    // the SDK starts its clock a second late and takes that second off
    assert.equal(waited.filter((ms) => ms === 9_000).length, 3);
  } finally { mock.restoreAll(); queue.forEach((c) => c.destroy()); deaf.kill("SIGKILL"); }
});
