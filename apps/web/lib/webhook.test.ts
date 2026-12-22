import test, { afterEach, mock } from "node:test";
import assert from "node:assert/strict";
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

test("a refused email is reported by status and code, without the account's address", async () => {
  process.env.RESEND_API_KEY = "fake";
  replies(403, { statusCode: 403, name: "validation_error", message: "You can only send testing emails to your own email address (MARK@example.com)." });
  assert.equal(await sendEmail({ to: "a@example.com", subject: "s", html: "h" }, { sent: () => "sent", notSent: (why) => why, unsure: (why) => `unsure: ${why}` }), "HTTP 403 validation_error");
});
