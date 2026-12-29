// The page where someone adds files for their AI app, used the way a person does: the real component in the tab of
// ../test-studio, with a made-up server behind it. Real browsers are walked through apart from this.
import { openTab, type Tab } from "../test-studio";
import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { FileDrop } from "@/components/file-drop";
import { msg } from "../i18n/errors";

type Reply = "takes it" | "takes it, and the answer is lost" | "the answer is lost" | "the host gives up" | { status: number; error: object };
/** The page, and a server that answers each file as `replies` says. */
async function opened({ lang = "en" as "en" | "zh", kept = [] as { name: string; key: string }[], store = true, most = 10 } = {}) {
  const tab = await openTab("slides", {}, { lang, screen: async () => createElement(FileDrop, { note: "n", space: "a", app: "Claude", kept, most, mb: 50 }) });
  const has = [...kept], replies: Reply[] = [], server = { looks: true };
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (url === "/api/uploads") return Response.json({ key: `k/${JSON.parse(init.body as string).name}`, url: "put", method: "PUT", headers: {} });
    if (url === "put") { if (!store) throw new TypeError("Failed to fetch"); return new Response(null); }
    assert.equal(url, "/api/connect/files");
    const { note, key } = JSON.parse(init.body as string);
    assert.equal(note, "n");
    if (!key) { if (!server.looks) throw new TypeError("Failed to fetch"); return Response.json({ files: has }); }
    const reply = replies.shift() ?? "takes it";
    if (typeof reply === "object") return Response.json({ error: reply.error }, { status: reply.status });
    if (reply.startsWith("takes it")) has.push({ name: key.slice(2), key });
    if (reply === "the host gives up") return new Response("FUNCTION_INVOCATION_TIMEOUT", { status: 504 });
    if (reply.endsWith("lost")) throw new TypeError("Failed to fetch");
    return Response.json({ files: has });
  }) as typeof fetch;
  return { tab, has, replies, server };
}
const until = async (tab: Tab, is: RegExp) => { for (const end = Date.now() + 5000; !is.test(tab.text());) { assert.ok(Date.now() < end, `${is}: ${tab.text()}`); await tab.does(() => new Promise((r) => setTimeout(r, 20))); } };
const NOT_TAKEN = /Not taken|not taken|failed|没有收下|上传失败|没有上传/;

test("a file that arrived is received, and then the person is told to go back to their app", async () => {
  const { tab } = await opened();
  await tab.attach("report.docx");
  await until(tab, /report\.docx ?Received/);
  assert.match(tab.text(), /Files received: 1\. Go back to Claude and tell it you are done\./);
});

test("when no answer came, the page looks for the file, and never says that it was not taken", async () => {
  for (const lang of ["en", "zh"] as const) {
    const { tab, has, replies, server } = await opened({ lang });
    replies.push("takes it, and the answer is lost");
    await tab.attach("a.docx");
    await until(tab, lang === "en" ? /Files received: 1/ : /收到 1 个文件/);

    const none: [string, Reply][] = [["lost", "the answer is lost"], ["host", "the host gives up"], ["host in its own words", { status: 504, error: { code: "504", message: "timed out" } }], ["site", { status: 500, error: msg("upload.unsure") }]];
    for (const [name, reply] of none) {
      replies.push(reply);
      await tab.attach(`${name}.docx`);
      await until(tab, lang === "en" ? /we can't tell whether this file arrived.*isn't there yet/ : /不确定有没有收到这个文件.*还没有找到/);
      assert.doesNotMatch(tab.text(), /tell it you are done|告诉它文件传好了/);
      assert.doesNotMatch(tab.text(), NOT_TAKEN);
      has.push({ name: `${name}.docx`, key: `k/${name}.docx` });
      await tab.press(lang === "en" ? "Check again" : "再看一次");
      await until(tab, lang === "en" ? /Files received: [2-5]/ : /收到 [2-5] 个文件/);
      assert.doesNotMatch(tab.text(), /can't tell|不确定/);
    }

    server.looks = false;
    replies.push("the answer is lost");
    await tab.attach("last.docx");
    await until(tab, lang === "en" ? /can't tell/ : /不确定/);
    assert.doesNotMatch(tab.text(), /isn't there yet|还没有找到/, "nobody looked");
    assert.doesNotMatch(tab.text(), NOT_TAKEN);
    await tab.leave();
  }
});

test("a reason of the server is given, and a file that never reached the store is said to have failed", async () => {
  const { tab, replies } = await opened();
  replies.push({ status: 422, error: msg("file.password") });
  await tab.attach("locked.xlsx");
  await until(tab, /Not taken: the file is password-protected/);
  assert.doesNotMatch(tab.text(), /Files received/);
  await tab.leave();
  const { tab: off } = await opened({ store: false });
  await off.attach("a.docx");
  await until(off, /Not taken: Upload failed/);
});

test("files over the number are named, and what a reload finds on the server is there again", async () => {
  const { tab } = await opened({ most: 2, kept: [{ name: "one.docx", key: "k/one" }, { name: "two.docx", key: "k/two" }] });
  assert.match(tab.text(), /one\.docx ?Received ?two\.docx ?Received/);
  await tab.attach("three.docx");
  await until(tab, /Up to 2 files at a time\. These were not uploaded: three\.docx/);
  assert.doesNotMatch(tab.text(), /tell it you are done/);
});

test("one confirmed file does not complete a batch with a refused file", async () => {
  const { tab, replies } = await opened({ kept: [{ name: "one.docx", key: "k/one" }] });
  replies.push({ status: 422, error: msg("file.password") });
  await tab.attach("locked.xlsx");
  await until(tab, /Not taken: the file is password-protected/);
  assert.doesNotMatch(tab.text(), /tell it you are done/);
  await tab.leave();
});
