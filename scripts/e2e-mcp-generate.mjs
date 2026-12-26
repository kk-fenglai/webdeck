#!/usr/bin/env node
// Checks generate_page end to end at protocol level, against a running site: upload a file, have Allpage write a
// page from it and from text, and poll read_page until the page is ready.
//   WEBDECK_TOKEN=<access token> node scripts/e2e-mcp-generate.mjs <base-url>
// The token is read from the environment and never printed. Each run uses one of the token's 20 generations an hour.
const base = process.argv[2]?.replace(/\/$/, "");
const token = process.env.WEBDECK_TOKEN;
if (!base || !token) throw new Error("usage: WEBDECK_TOKEN=<access token> node scripts/e2e-mcp-generate.mjs <base-url>");

const POLL_MS = 5000;
const GIVE_UP_MS = 5 * 60_000;

let step = 0;
const ok = (msg) => console.log(`ok ${++step}  ${msg}`);
function assert(cond, msg) { if (!cond) throw new Error(`FAIL: ${msg}`); }

const auth = { authorization: `Bearer ${token}` };
let rpcId = 0;
async function rpc(method, params) {
  const res = await fetch(`${base}/api/mcp`, {
    method: "POST", headers: { ...auth, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  assert(res.ok, `${method} answered HTTP ${res.status}`);
  const body = await res.json();
  assert(!body.error, `${method} failed: ${body.error?.message}`);
  return body.result;
}
/** Calls a tool; returns its parsed answer, or { refused } with the message when the tool refused. */
async function tool(name, args) {
  const r = await rpc("tools/call", { name, arguments: args });
  const text = r.content[0].text;
  return r.isError ? { refused: text } : JSON.parse(text);
}
const upload = (body, headers) => fetch(`${base}/api/mcp/files`, { method: "POST", body, headers });
const csv = () => {
  const body = new FormData();
  body.append("file", new File(["month,revenue,customers\n2026-07,420,31\n2026-08,465,34\n2026-09,515,38\n"], "q3-sales.csv", { type: "text/csv" }));
  return body;
};

const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e-mcp-generate", version: "1" } });
assert(init.serverInfo?.name === "webdeck", "the server introduces itself as webdeck");
assert(/generate_page/.test(init.instructions) && init.instructions.includes("/api/mcp/files"), "the instructions explain generate_page and the upload command");
ok(`initialize: protocol ${init.protocolVersion}, instructions cover generate_page and the upload`);

const { tools } = await rpc("tools/list");
const names = tools.map((t) => t.name);
for (const name of ["list_pages", "read_page", "create_page", "generate_page", "update_page", "publish_page"]) assert(names.includes(name), `tools/list has ${name}`);
ok(`tools/list: ${names.join(", ")}`);

const anonymous = await upload(csv(), {});
assert(anonymous.status === 401, `an upload without a token is refused with 401, got ${anonymous.status}`);
ok("upload without a token: 401");

const uploaded = await upload(csv(), auth);
const file = await uploaded.json();
assert(uploaded.ok && typeof file.file_id === "string", `the upload answers a file_id, got HTTP ${uploaded.status} ${JSON.stringify(file)}`);
ok(`upload q3-sales.csv: file ${file.file_id}, read as ${file.kind}`);

const unknown = await tool("generate_page", { user_agreed: true, instruction: "Make a page", file_ids: ["00000000-0000-0000-0000-000000000000"] });
assert(unknown.refused && /among your uploads/.test(unknown.refused), "a file id that is not one of my uploads is refused");
ok("generate_page with a file id that is not mine: refused");

const unasked = await tool("generate_page", { instruction: "Make a page", file_ids: [file.file_id] });
assert(/paid feature/.test(unasked.refused ?? ""), "a call that does not say the user agreed is refused");
ok("generate_page without the user's yes: refused");

const started = await tool("generate_page", {
  user_agreed: true,
  instruction: "Make a short page on third-quarter sales for the sales team.",
  text: "Notes from the review meeting: the September figure includes one large order from a new customer. The team wants to keep the customer count growing in the fourth quarter.",
  file_ids: [file.file_id],
});
assert(!started.refused, `generate_page was refused: ${started.refused}`);
assert(started.status === "generating" && started.id && started.studio_url?.includes(`/reports/${started.id}`), "generate_page answers at once with the id, the studio link and the status generating");
ok(`generate_page: page ${started.id} is generating, opens at ${started.studio_url}`);

const began = Date.now();
let page;
let polls = 0;
for (;;) {
  page = await tool("read_page", { id: started.id });
  polls++;
  assert(!page.refused, `read_page was refused: ${page.refused}`);
  assert(["generating", "ready", "failed"].includes(page.status), `read_page reports a known status, got ${page.status}`);
  if (page.status !== "generating") break;
  assert(Date.now() - began < GIVE_UP_MS, `still generating after ${GIVE_UP_MS / 60_000} minutes`);
  await new Promise((r) => setTimeout(r, POLL_MS));
}
assert(page.status === "ready", `generation failed: ${page.error}`);
ok(`read_page: ready after ${Math.round((Date.now() - began) / 1000)} s and ${polls} polls`);

assert(page.slides.length > 0 && page.slides.every((s) => s.trim()), "the page has slides");
ok(`the page has ${page.slides.length} slides and is titled "${page.title}"`);

const read = page.sources.filter((s) => s.read);
assert(page.sources.length === 2 && read.length === 2, `both sources are listed as read, got ${JSON.stringify(page.sources)}`);
assert(page.sources.some((s) => s.id === file.file_id), "the uploaded file is one of the sources");
ok(`sources: ${page.sources.map((s) => s.name).join(", ")}`);

const listed = await tool("list_pages", {});
assert(listed.some((p) => p.id === started.id), "the new page is in list_pages");
ok("list_pages includes the new page");

console.log(`\nall ${step} checks passed`);
