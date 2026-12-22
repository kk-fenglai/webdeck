import test, { afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { sendEmail } from "./email";
import { postWebhook } from "./webhook";

afterEach(() => mock.restoreAll());
const url = "https://robot.example.com/send?key=MARK-KEY";
const replies = (status: number, body: unknown) => {
  mock.restoreAll();
  mock.method(globalThis, "fetch", async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
};

test("a refused alert is reported by code, never with the robot's address or the service's words", async () => {
  replies(200, { errcode: 93000, errmsg: `invalid webhook url ${url}` });
  assert.equal(await postWebhook(url, {}), "errcode 93000");
  replies(500, {});
  assert.equal(await postWebhook(url, {}), "HTTP 500");
  replies(200, { errcode: 0, errmsg: "ok" });
  assert.equal(await postWebhook(url, {}), null);
  mock.restoreAll();
  assert.equal(await postWebhook("https://[MARK-KEY", {}), "no connection (ERR_INVALID_URL)");
  assert.equal(await postWebhook("http://127.0.0.1:1/?key=MARK-KEY", {}), "no connection");
});

const says = (res: ServerResponse, body: string) => { res.writeHead(200, { "content-type": "application/json" }); res.write(body); };
const ROBOTS: [name: string, how: (res: ServerResponse) => void, why: string | null][] = [
  ["takes the alert", (res) => { says(res, '{"errcode":0}'); res.end(); }, null],
  ["never answers", () => {}, "timed out"],
  ["starts to answer and stops", (res) => says(res, '{"errcode"'), "timed out"],
  ["answers a little at a time without end", (res) => { says(res, '{"errcode":0'); const t = setInterval(() => res.write(" "), 50); res.on("close", () => clearInterval(t)); }, "timed out"],
  ["takes it only after the time is up", (res) => { setTimeout(() => { says(res, '{"errcode":0}'); res.end(); }, 700); }, "timed out"],
  ["hangs up without an answer", (res) => { res.destroy(); }, "no answer"],
  ["breaks off while it answers", (res) => { says(res, '{"errcode"'); setTimeout(() => res.destroy(), 50); }, "no answer"],
];
for (const [name, how, why] of ROBOTS) test(`a robot that ${name}: ${why ?? "sent"}, asked once, within 10 seconds`, { timeout: 5000 }, async () => {
  let asked = 0;
  const server = createServer((req, res) => { req.resume().on("end", () => { asked++; how(res); }); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const limits: number[] = [], timeout = AbortSignal.timeout.bind(AbortSignal);
  mock.method(AbortSignal, "timeout", (ms: number) => { limits.push(ms); return timeout(500); });
  try {
    assert.equal(await postWebhook(`http://127.0.0.1:${(server.address() as AddressInfo).port}/?key=MARK-KEY`, {}), why);
    await new Promise((r) => setTimeout(r, 400)); // a late answer, or a rejection nobody handled, would surface now
    assert.deepEqual([asked, limits], [1, [10_000]]);
  } finally { server.closeAllConnections(); server.close(); }
});

test("a refused email is reported by status and code, without the account's address", async () => {
  process.env.RESEND_API_KEY = "fake";
  replies(403, { statusCode: 403, name: "validation_error", message: "You can only send testing emails to your own email address (MARK@example.com)." });
  assert.equal(await sendEmail({ to: "a@example.com", subject: "s", html: "h" }, { sent: () => "sent", notSent: (why) => why, unsure: (why) => `unsure: ${why}` }), "HTTP 403 validation_error");
});
