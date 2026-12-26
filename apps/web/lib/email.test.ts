// The three ways a mail can end, against a server on this machine that stands in for Resend and answers, breaks off or stays silent.
import test, { after, before, mock } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { format } from "node:util";
import { sendEmail } from "./email";
import { mailHtml, mailLink, robotText } from "./markup";
import { postRobot } from "./webhook";

const MAIL = { to: "MARK@example.com", subject: "s", html: mailHtml`h` };
let answer: (res: ServerResponse) => void = (res) => { res.end(); };
let requests = 0;
const server = createServer((req, res) => { req.resume().on("end", () => { requests++; answer(res); }); });
const env = { key: process.env.RESEND_API_KEY, base: process.env.RESEND_BASE_URL };
before(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.RESEND_API_KEY = "fake";
  process.env.RESEND_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await fetch(process.env.RESEND_BASE_URL, { method: "POST" }).catch(() => {}); // the first request of a process is slow
});
after(() => {
  server.closeAllConnections(); server.close();
  for (const [name, v] of [["RESEND_API_KEY", env.key], ["RESEND_BASE_URL", env.base]] as const) if (v === undefined) delete process.env[name]; else process.env[name] = v;
});

const reply = (status: number, body: string) => (res: ServerResponse) => { res.writeHead(status, { "content-type": "application/json" }); res.end(body); };
const error = (statusCode: number, name: string) => reply(statusCode, JSON.stringify({ statusCode, name, message: "MARK@example.com may not" }));

/** Everything one mail led to: each handler that ran, how often Resend was asked, what was logged. The time limit is cut to half a second. */
async function ends(how: (res: ServerResponse) => void) {
  answer = how; requests = 0;
  const limits: number[] = [], ran: string[] = [], lines: string[] = [];
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  const spies = [
    mock.method(AbortSignal, "timeout", (ms: number) => { limits.push(ms); return timeout(500); }),
    ...(["error", "warn", "log"] as const).map((k) => mock.method(console, k, (...a: unknown[]) => { lines.push(format(...a)); })),
  ];
  const note = (name: string) => (why?: string) => { ran.push(why ? `${name}: ${why}` : name); };
  try {
    await sendEmail(MAIL, { sent: note("sent"), notSent: note("not sent"), unsure: note("unsure") });
    await new Promise((r) => setTimeout(r, 400)); // a late answer, or a rejection nobody handled, would surface now
  } finally { spies.forEach((s) => s.mock.restore()); }
  assert.equal(requests, 1, "a mail is never sent again by itself");
  assert.deepEqual(limits, [10_000]);
  assert.deepEqual(lines, []);
  return ran;
}

const ENDS: [name: string, how: (res: ServerResponse) => void, end: string][] = [
  ["accepts the mail", reply(200, '{"id":"1"}'), "sent"],
  ["refuses the address", error(403, "validation_error"), "not sent: HTTP 403 validation_error"],
  ["has had too many", error(429, "rate_limit_exceeded"), "not sent: HTTP 429 rate_limit_exceeded"],
  ["breaks while handling it", error(500, "application_error"), "unsure: HTTP 500 application_error"],
  ["is behind a gateway that gave up", reply(504, "<h1>MARK</h1>"), "unsure: HTTP 504 application_error"],
  ["hangs up without an answer", (res) => { res.destroy(); }, "unsure: no answer"],
  ["accepts it in words nobody can read", reply(200, "<h1>MARK</h1>"), "unsure: no answer"],
  ["fails without a word", reply(500, "null"), "unsure: no answer"],
  ["never answers", () => {}, "unsure: timed out"],
  ["accepts it only after the time is up", (res) => { setTimeout(() => reply(200, '{"id":"1"}')(res), 700); }, "unsure: timed out"],
  ["starts to answer and stops", (res) => { res.writeHead(200, { "content-type": "application/json" }); res.write('{"id"'); }, "unsure: timed out"],
];
for (const [name, how, end] of ENDS) test(`Resend ${name}: ${end}`, async () => assert.deepEqual(await ends(how), [end]));

// Type checking fails here when a caller could leave out one of the three ends, or put a mail's HTML or a link together by hand.
void (() => {
  // @ts-expect-error nothing says what happens then
  void sendEmail(MAIL);
  // @ts-expect-error a mail that may have gone out is neither sent nor not sent
  void sendEmail(MAIL, { sent: () => 1, notSent: () => 2 });
  // @ts-expect-error a mail that was not sent
  void sendEmail(MAIL, { sent: () => 1, unsure: () => 2 });
  const ends = { sent: () => 1, notSent: () => 2, unsure: () => 3 }, name = "<b>";
  // @ts-expect-error HTML from a string: nothing escaped the name
  void sendEmail({ to: "a@example.com", subject: "s", html: `<p>${name}</p>` }, ends);
  // @ts-expect-error an address that appUrl did not make
  mailLink("https://outside.example.com", "", name);
  // @ts-expect-error a group message is not a mail
  void sendEmail({ to: "a@example.com", subject: "s", html: robotText`${name}` }, ends);
  // @ts-expect-error Markdown from a string
  void postRobot("wecom", "", { title: name, body: `**${name}**` }, ends);
});

test("a value inside a tag or an address is refused", () => {
  const outside = "https://outside.example.com";
  assert.throws(() => mailHtml`<a href="${outside}">x</a>`, /mailLink/);
  assert.throws(() => robotText`[x](${outside})`, /robotLink/);
});

test("ordinary names, emails and file names look the same in a group message", () => {
  for (const s of ["Müller & Söhne GmbH", "john_doe@example.com", "2026 报价 v2.0（Q4_final.xlsx）", "A-1 / 20% #3 (new)!"]) assert.equal(robotText`${s}`.source.replaceAll("\u200B", ""), s);
});
