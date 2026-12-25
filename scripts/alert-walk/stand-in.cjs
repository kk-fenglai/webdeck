// Stands in for DingTalk, which refuses every message, and for the mail service, whose mails are written to a file.
const { appendFileSync } = require("node:fs"), real = globalThis.fetch;
globalThis.fetch = async (to, init) => {
  const { hostname } = new URL(to instanceof Request ? to.url : String(to));
  if (hostname === "oapi.dingtalk.com") return Response.json({ errcode: 310000, errmsg: "keywords not in content" });
  if (hostname === "mail.invalid") { appendFileSync(process.env.SENT, String(init.body) + "\n"); return Response.json({ id: "1" }); }
  return real(to, init);
};
