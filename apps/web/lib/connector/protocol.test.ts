import test from "node:test";
import assert from "node:assert/strict";

import "./test-env";
import { NextRequest } from "next/server";
import { answer, INSTRUCTIONS, SIGNED_IN_INSTRUCTIONS } from "./protocol";
import { POST as upload } from "../../app/api/mcp/files/route";
import { POST as mcp } from "../../app/api/mcp/route";

const caller = {
  user: { id: "u1", email: "lin@example.com", name: null }, org: { id: "o1", settings: {} }, member: {}, tokenId: "t1",
} as unknown as Parameters<typeof answer>[1];
const scheduled: (() => Promise<void>)[] = [];
const later = (work: () => Promise<void>) => { scheduled.push(work); };

type Listed = { name: string; description: string; inputSchema: { properties: Record<string, { enum?: string[]; maxItems?: number; maxLength?: number }>; required?: string[] } };
const list = async () => ((await answer({ jsonrpc: "2.0", id: 1, method: "tools/list" }, caller, later)) as { result: { tools: Listed[] } }).result.tools;
const call = async (name: string, args: unknown) =>
  ((await answer({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } }, caller, later)) as { result: { isError?: boolean; content: { text: string }[] } }).result;

test("the server lists the page tools, generate_page and delete_page", async () => {
  assert.deepEqual((await list()).map((t) => t.name), ["list_pages", "read_page", "create_page", "generate_page", "update_page", "publish_page", "delete_page"]);
});

test("generate_page asks for one instruction, takes a title, the kind, text, URLs and file ids, and a reading or presenting mode for slides", async () => {
  const tool = (await list()).find((t) => t.name === "generate_page")!;
  assert.deepEqual(tool.inputSchema.required, ["instruction"]);
  assert.deepEqual(Object.keys(tool.inputSchema.properties), ["user_agreed", "instruction", "title", "kind", "text", "urls", "file_ids", "mode", "theme", "include_internal_columns"]);
  assert.deepEqual(tool.inputSchema.properties.kind.enum, ["slides", "page"]);
  assert.deepEqual(tool.inputSchema.properties.mode.enum, ["read", "present"]);
  assert.equal(tool.inputSchema.properties.title.maxLength, 120);
  assert.equal(tool.inputSchema.properties.urls.maxItems, 10);
  assert.equal(tool.inputSchema.properties.file_ids.maxItems, 10);
  assert.equal(tool.inputSchema.properties.instruction.maxLength, 4000);
  assert.equal(tool.inputSchema.properties.text.maxLength, 800_000);
});

test("the calling model is told that generation goes on after the answer, and how to poll", async () => {
  const tools = await list();
  const generate = tools.find((t) => t.name === "generate_page")!.description;
  assert.match(generate, /Returns at once/);
  assert.match(generate, /read_page with this id every 15 seconds/);
  assert.match(generate, /20 generations an hour/);
  const read = tools.find((t) => t.name === "read_page")!.description;
  for (const status of ["generating", "ready", "failed"]) assert.match(read, new RegExp(`"${status}"`));
  assert.match(INSTRUCTIONS, /curl -sS -F "file=@\/path\/to\/file" -H "Authorization: Bearer \$WEBDECK_TOKEN" \S+\/api\/mcp\/files/);
});

test("arguments that do not fit are refused before anything is created", async () => {
  const urls = (n: number) => Array.from({ length: n }, (_, i) => `https://example.com/${i}`);
  const refused: [string, unknown, RegExp][] = [
    ["no instruction", { text: "notes" }, /instruction/],
    ["an empty instruction", { instruction: "" }, /instruction/],
    ["an instruction of only spaces", { instruction: "   " }, /Say what the page should be/],
    ["an instruction over 4000 characters", { instruction: "x".repeat(4001) }, /instruction/],
    ["text over 800,000 characters", { instruction: "make a page", text: "x".repeat(800_001) }, /text/],
    ["a mode that does not exist", { instruction: "make a page", mode: "slides" }, /mode/],
    ["the old mode that read like a web page", { instruction: "make a page", mode: "web" }, /mode/],
    ["a kind that does not exist", { instruction: "make a page", kind: "web" }, /kind/],
    ["a Free page with a slides mode", { instruction: "make a page", kind: "page", mode: "present" }, /Free page designs its own look: it takes no "mode"/],
    ["a Free page with a theme", { instruction: "make a page", kind: "page", theme: "vault" }, /takes no "theme"/],
    ["an empty title", { instruction: "make a page", title: "  " }, /"title" is empty/],
    ["eleven URLs", { instruction: "make a page", urls: urls(11) }, /urls/],
    ["six URLs and five files", { instruction: "make a page", urls: urls(6), file_ids: ["a", "b", "c", "d", "e"] }, /at most 10 files and URLs together; this call has 11/],
    ["a file path instead of a URL", { instruction: "make a page", urls: ["/tmp/report.pdf"] }, /is not an http\(s\) URL/],
    ["a URL that is not http", { instruction: "make a page", urls: ["ftp://example.com/a.pdf"] }, /is not an http\(s\) URL/],
    ["an unknown theme", { instruction: "make a page", theme: "no-such-theme" }, /Unknown theme/],
  ];
  for (const [what, args, reason] of refused) {
    const r = await call("generate_page", { user_agreed: true, ...(args as object) });
    assert.equal(r.isError, true, what);
    assert.match(r.content[0].text, reason, what);
  }
  assert.equal(scheduled.length, 0, "no generation was started");
});

test("Allpage's AI writes nothing until the call says that the user agreed", async () => {
  const material = { instruction: "make a page", text: "notes", urls: ["https://example.com/a"], file_ids: ["a"] };
  for (const [what, args] of Object.entries({ "left out": material, "false": { ...material, user_agreed: false } })) {
    const r = await call("generate_page", args);
    assert.equal(r.isError, true, what);
    assert.match(r.content[0].text, /^Nothing was written: .*paid feature.*create_page, which is free.*only after they say yes/, what);
  }
  assert.equal((await call("generate_page", { ...material, user_agreed: "yes" })).isError, true, "only true is a yes");
  assert.equal(scheduled.length, 0, "no generation was started");
});

test("the calling model is told to write pages itself, and to offer Allpage's writing once, as a paid feature", async () => {
  assert.match(INSTRUCTIONS, /Write the page yourself and call create_page/);
  assert.match(INSTRUCTIONS, /in files or at URLs, read them with your own tools first/);
  assert.match(INSTRUCTIONS, /Offer it once for a page, and say plainly that it is a paid feature/);
  assert.match(INSTRUCTIONS, /Only when the user says yes, upload the files and call generate_page with "user_agreed": true/);
  assert.match((await list()).find((t) => t.name === "generate_page")!.description, /^A paid feature: .*Call this only after the user has agreed/);
});

test("every tool and the server instructions say how slides and a Free page differ", async () => {
  const tools = await list();
  const described = (name: string) => tools.find((t) => t.name === name)!;
  for (const name of ["create_page", "generate_page"]) {
    assert.deepEqual(described(name).inputSchema.properties.kind.enum, ["slides", "page"], name);
    assert.match((described(name).inputSchema.properties.kind as { description?: string }).description ?? "", /Free page, one HTML document/, name);
  }
  assert.match((described("generate_page").inputSchema.properties.mode as { description?: string }).description ?? "", /never a Free page/);
  assert.match(described("read_page").description, /Free page comes back as its HTML document in "html"/);
  assert.match(described("read_page").description, /restarted once by itself/);
  assert.match(described("update_page").description, /For a Free page, give the whole new HTML document in "html"/);
  assert.match(INSTRUCTIONS, /Free page \(kind "page"\): one free-scrolling HTML web page/);
  assert.match(INSTRUCTIONS, /Writing a Free page/);
  for (const inst of [INSTRUCTIONS, SIGNED_IN_INSTRUCTIONS]) {
    assert.match(inst, /wd:store:get/);
    assert.match(inst, /wd:store:set/);
    assert.match(inst, /wd:store:done/);
    assert.match(inst, /20,000/);
    assert.match(inst, /before the initial get reply/i);
    assert.match(inst, /preserve unknown IDs/i);
    assert.match(inst, /add it only when asked/i);
  }
});

test("delete_page takes one id and is to be called only when the user asks", async () => {
  const tool = (await list()).find((t) => t.name === "delete_page")!;
  assert.deepEqual(tool.inputSchema.required, ["id"]);
  assert.match(tool.description, /only when the user has asked, in so many words, to delete/);
  assert.match(tool.description, /cannot be undone/);
});

test("create_page refuses content of the other kind before anything is created", async () => {
  const doc = "<!DOCTYPE html><html><body>hi</body></html>";
  const refused: [string, unknown, RegExp][] = [
    ["a Free page without html", { kind: "page", title: "Launch" }, /needs its HTML document in "html"/],
    ["a Free page with slides", { kind: "page", title: "Launch", html: doc, slides: ["## a"] }, /takes "html", not "slides"/],
    ["a Free page with a theme and values", { kind: "page", title: "Launch", html: doc, theme: "vault", values: [] }, /not "values", "theme"/],
    ["a Free page that is not a document", { kind: "page", title: "Launch", html: "<h1>hi</h1>" }, /one complete HTML document/],
    ["slides given html", { title: "Launch", html: doc }, /pass kind "page"/],
    ["slides with no slides", { kind: "slides", title: "Launch" }, /at least one slide/],
    ["no title", { kind: "page", title: " ", html: doc }, /needs a title/],
  ];
  for (const [what, args, reason] of refused) {
    const r = await call("create_page", args);
    assert.equal(r.isError, true, what);
    assert.match(r.content[0].text, reason, what);
  }
});

const form = () => { const body = new FormData(); body.append("file", new File(["hello"], "note.txt", { type: "text/plain" })); return body; };

test("the upload endpoint takes no file without an access token", async () => {
  for (const authorization of [undefined, "Bearer not-a-webdeck-token", "Basic dGVzdDp0ZXN0", "wd_missing_the_word_bearer"]) {
    const res = await upload(new NextRequest("http://localhost/api/mcp/files", { method: "POST", body: form(), headers: authorization ? { authorization } : {} }));
    assert.equal(res.status, 401, String(authorization));
    assert.equal(res.headers.get("www-authenticate"), "Bearer");
    assert.match((await res.json()).error, /access token is required/);
  }
});

test("the MCP endpoint still answers nothing without an access token", async () => {
  const res = await mcp(new NextRequest("http://localhost/api/mcp", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) }));
  assert.equal(res.status, 401);
});

test("create_page takes the language of the page, and does not ask for it", async () => {
  const tool = (await list()).find((t) => t.name === "create_page")!;
  assert.ok("lang" in tool.inputSchema.properties);
  assert.ok(!tool.inputSchema.required?.includes("lang"));
  assert.match(INSTRUCTIONS, /call create_page, with the language you write in as "lang"/);
});

const signedIn = { ...caller, tokenId: undefined } as typeof caller;
const asked = async (as: typeof caller, method: string, params?: Record<string, unknown>) => ((await answer({ jsonrpc: "2.0", id: 3, method, params }, as, later)) as { result: { instructions: string; tools: Listed[] } }).result;

test("an app that someone signed in to is told nothing of tokens, and how files get to Allpage as they are", async () => {
  const { instructions } = await asked(signedIn, "initialize"), { tools } = await asked(signedIn, "tools/list");
  assert.equal(instructions, SIGNED_IN_INSTRUCTIONS);
  const all = `${instructions}\n${JSON.stringify(tools)}`;
  for (const word of [/curl/i, /token/i, /bearer/i, /authorization/i, /api\/mcp\/files/]) assert.ok(!word.test(all), `${word}: ${all.slice(Math.max(0, all.search(word) - 80), all.search(word) + 80)}`);
  assert.match(instructions, /For files, call add_files\./);
  assert.match(instructions, /do not copy a file's words into "text" instead/);
  assert.match(instructions, /请打开这个链接，把文件拖进去，好了告诉我。/);
  assert.match(instructions, /add_files names them in "internal_columns"/);
  assert.match(tools.find((t) => t.name === "add_files")!.description, /only after the user agreed/);
  assert.equal((await asked(caller, "initialize")).instructions, INSTRUCTIONS);
});

test("signed in or with a token, an app has the same tools, but for the one that stands in for the token", async () => {
  const list = async (as: typeof caller) => (await asked(as, "tools/list")).tools;
  const [signed, token] = [await list(signedIn), await list(caller)];
  assert.deepEqual(signed.filter((t) => t.name !== "add_files"), token);
  assert.equal(signed.length, token.length + 1);
});
