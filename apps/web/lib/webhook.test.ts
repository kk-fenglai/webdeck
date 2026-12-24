import test, { afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { sendEmail } from "./email";
import { mailHtml, robotText } from "./markup";
import { postRobot, testCode, testNote } from "./webhook";

afterEach(() => mock.restoreAll());
const url = "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=MARK-KEY";
const ask = (to: string) => postRobot("wecom", to, { title: "t", body: robotText`t` }, { sent: () => "sent", notSent: (why) => `not sent: ${why}`, unsure: (why) => `unsure: ${why}` });
/** Answers in the robot's place from a server on this machine. */
const standIn = (port: number) => {
  const real = globalThis.fetch;
  mock.method(globalThis, "fetch", (_: unknown, init?: RequestInit) => real(`http://127.0.0.1:${port}/?key=MARK-KEY`, init));
};
const replies = (status: number, body: unknown) => {
  mock.restoreAll();
  mock.method(globalThis, "fetch", async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
};

test("a refused alert is reported by code, never with the robot's address or the service's words", async () => {
  replies(200, { errcode: 93000, errmsg: `invalid webhook url ${url}` });
  assert.equal(await ask(url), "not sent: errcode 93000");
  replies(404, {});
  assert.equal(await ask(url), "not sent: HTTP 404");
  replies(500, {});
  assert.equal(await ask(url), "unsure: HTTP 500");
  replies(200, { errcode: 0, errmsg: "ok" });
  assert.equal(await ask(url), "sent");
  mock.restoreAll();
  standIn(1); // a port fetch refuses
  assert.equal(await ask(url), "unsure: no connection");
});

const says = (res: ServerResponse, body: string) => { res.writeHead(200, { "content-type": "application/json" }); res.write(body); };
const ROBOTS: [name: string, how: (res: ServerResponse) => void, why: string][] = [
  ["takes the alert", (res) => { says(res, '{"errcode":0}'); res.end(); }, "sent"],
  ["never answers", () => {}, "unsure: timed out"],
  ["starts to answer and stops", (res) => says(res, '{"errcode"'), "unsure: timed out"],
  ["answers a little at a time without end", (res) => { says(res, '{"errcode":0'); const t = setInterval(() => res.write(" "), 50); res.on("close", () => clearInterval(t)); }, "unsure: timed out"],
  ["takes it only after the time is up", (res) => { setTimeout(() => { says(res, '{"errcode":0}'); res.end(); }, 700); }, "unsure: timed out"],
  ["sends the alert on to another address", (res) => { res.writeHead(307, { location: "/elsewhere" }); res.end(); }, "not sent: HTTP 307"],
  ["hangs up without an answer", (res) => { res.destroy(); }, "unsure: no answer"],
  ["breaks off while it answers", (res) => { says(res, '{"errcode"'); setTimeout(() => res.destroy(), 50); }, "unsure: no answer"],
];
for (const [name, how, why] of ROBOTS) test(`a robot that ${name}: ${why}, asked once, within 10 seconds`, { timeout: 5000 }, async () => {
  let asked = 0;
  const server = createServer((req, res) => { req.resume().on("end", () => { asked++; how(res); }); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const limits: number[] = [], timeout = AbortSignal.timeout.bind(AbortSignal);
  mock.method(AbortSignal, "timeout", (ms: number) => { limits.push(ms); return timeout(500); });
  try {
    standIn((server.address() as AddressInfo).port);
    assert.equal(await ask(url), why);
    await new Promise((r) => setTimeout(r, 400)); // a late answer, or a rejection nobody handled, would surface now
    assert.deepEqual([asked, limits], [1, [10_000]]);
  } finally { server.closeAllConnections(); server.close(); }
});

test("a robot nobody can connect to: certainly not sent", async () => {
  const server = createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  await new Promise((r) => server.close(r));
  standIn(port);
  assert.equal(await ask(url), "not sent: no connection (ECONNREFUSED)");
});

test("the page says of a test message only what Allpage itself put into its address", () => {
  const says = (test?: string) => testNote(test, (zh) => zh);
  assert.equal(says("ok"), "测试消息已发出，去群里看看。");
  assert.equal(says("unsure"), "不确定有没有发到群里，请先去群里看看。");
  for (const why of ["errcode 93000", "errcode -1", "errcode ?", "HTTP 404", "HTTP 307", "no connection (ENOTFOUND)"]) assert.equal(says(testCode(why)), `发送失败: ${why}`);
  assert.equal(says(testCode("errcode call-0800-MARK")), "发送失败: errcode ?");
  for (const other of [undefined, "", "timed out", "call 0800", "errcode 1 call 0800", "HTTP 404\ncall 0800", "no connection (MARK)", "OK"]) assert.equal(says(other), null, other);
});

test("a refused email is reported by status and code, without the account's address", async () => {
  process.env.RESEND_API_KEY = "fake";
  replies(403, { statusCode: 403, name: "validation_error", message: "You can only send testing emails to your own email address (MARK@example.com)." });
  assert.equal(await sendEmail({ to: "a@example.com", subject: "s", html: mailHtml`h` }, { sent: () => "sent", notSent: (why) => why, unsure: (why) => `unsure: ${why}` }), "HTTP 403 validation_error");
});
