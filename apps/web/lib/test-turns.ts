// Imported first by tests that run whole AI turns: the real chat routes and the connector as a signed-in person, on the
// database of ./db/test-db. A server in this process plays the model and keeps what it was sent.
import "next/dist/server/node-environment-baseline";
import { migrated } from "./db/test-db";
import { after, before } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { encode } from "next-auth/jwt";
import { NextRequest } from "next/server";
import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { ResponseCookies } from "next/dist/server/web/spec-extension/cookies";
import { db } from "./db";
import { decks, deckSources, members, orgs, users } from "./db/schema";

/** A provider's refusal: with its HTTP status, or in an answer that began with 200, as OpenRouter does once a request is under way. */
export type Refusal = { status: number; error?: object; headers?: Record<string, string>; late?: boolean };
/** What the model answers a streamed call with, what each call uses, what it refuses every call with, and everything it was sent. */
export const model = { answer: "", refuse: null as Refusal | null, usage: undefined as object | undefined, plain: { mode: "rewrite", edits: [], replyLang: "", reply: "" } as object, sent: [] as string[],
  /** What becomes of a call, by how many were sent since `sent` was emptied: no answer at all, half of one, or "busy, come back in half a minute". */
  stuck: (() => undefined) as (call: number) => "silent" | "half" | "busy" | undefined,
  /** What happens elsewhere while the model writes its streamed answer. */
  meanwhile: null as (() => Promise<unknown>) | null,
  /** Calls whose connection was closed from this side before they were answered. */
  brokenOff: 0 };
/** The model answers a translation with what `answer` makes of each text, and leaves out those it makes undefined. */
export function translates(answer: (text: string) => string | undefined) {
  model.plain = {
    toJSON() {
      const { messages } = JSON.parse(model.sent.at(-1)!) as { messages: { role: string; content: string }[] };
      const { segments } = JSON.parse(messages.find((m) => m.role === "user")!.content) as { segments: { id: number; text: string }[] };
      return { segments: segments.flatMap(({ id, text }) => { const said = answer(text); return said === undefined ? [] : [{ id, text: said }]; }) };
    },
  };
}
const server = createServer((req, res) => {
  let body = "";
  // a character of several bytes can arrive in two pieces
  req.setEncoding("utf8").on("data", (d) => { body += d; }).on("end", async () => {
    model.sent.push(body);
    const base = { id: "1", created: 0, model: "test" };
    const stuck = model.stuck(model.sent.length);
    if (stuck === "busy") { res.writeHead(503, { "retry-after": "30" }).end("{}"); return; }
    if (stuck) {
      res.on("close", () => { model.brokenOff++; });
      if (stuck === "half") res.writeHead(200, { "content-type": "application/json" }).write('{"id":');
      return;
    }
    if (model.refuse) {
      const { status, error, headers = {}, late } = model.refuse;
      const said = { error: { code: status, message: "PROVIDER-WORDS sk-or-FAKE", ...error } };
      const streamed = late && JSON.parse(body).stream;
      // without the last header the SDK asks again, seconds later
      res.writeHead(late ? 200 : status, { ...headers, "x-should-retry": "false", "content-type": streamed ? "text/event-stream" : "application/json" });
      res.end(streamed ? `data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", ...said, choices: [{ index: 0, delta: { content: "" }, finish_reason: "error" }] })}\n\n` : JSON.stringify(said));
      return;
    }
    if (!JSON.parse(body).stream) {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ ...base, object: "chat.completion", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", refusal: null, content: JSON.stringify(model.plain) } }], usage: model.usage }));
      return;
    }
    await model.meanwhile?.();
    res.setHeader("content-type", "text/event-stream");
    res.end(`data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content: model.answer }, finish_reason: "stop" }] })}\n\ndata: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [], usage: model.usage })}\n\ndata: [DONE]\n\n`);
  });
});

type Route = (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
type Routes = { slides: Route; page: Route; attach: Route; choose: Route; remove: Route };
type Person = { org: typeof orgs.$inferSelect; user: typeof users.$inferSelect & { email: string }; member: typeof members.$inferSelect; tokenId: string };
let loaded: Routes;
let connector: typeof import("./connector/protocol");
let person: Person;
let other: string;
export const routes = () => loaded;
/** The person every request is from, unless it says otherwise. */
export const who = () => person;
/** A colleague with no access of their own to the projects made here. */
export const viewer = () => other;

before(async () => {
  await migrated();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  Object.assign(process.env, { AUTH_SECRET: "only-for-this-test", OPENAI_API_KEY: "fake-key", OPENAI_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1` });
  delete process.env.AUTH_URL;
  delete process.env.WEBDECK_AI_MOCK;
  const files = await import("../app/api/slides/[id]/files/route") as unknown as { POST: Route; PATCH: Route; DELETE: Route };
  loaded = { slides: (await import("../app/api/slides/[id]/chat/route")).POST, page: (await import("../app/api/pages/[id]/chat/route")).POST, attach: files.POST, choose: files.PATCH, remove: files.DELETE };
  connector = await import("./connector/protocol");
  const [user, colleague] = await db.insert(users).values([{ email: "a@example.com" }, { email: "b@example.com" }]).returning();
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: "kaiyue" }).returning();
  const [member] = await db.insert(members).values([{ orgId: org.id, userId: user.id, role: "admin" }, { orgId: org.id, userId: colleague.id, role: "rep" }]).returning();
  person = { org, user: { ...user, email: "a@example.com" }, member, tokenId: "t" };
  other = colleague.id;
});
after(() => { server.close(); server.closeAllConnections(); });

/** A signed-in request to a project's route, read to its end. */
export async function ask(route: Route, id: string, body: unknown, as = person.user.id): Promise<{ status: number; text: string }> {
  const session = await encode({ token: { sub: as }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" });
  const cookies = new ResponseCookies(new Headers());
  cookies.set("authjs.session-token", session);
  const headers = new Headers({ host: "localhost:3000", "x-forwarded-proto": "http", cookie: `authjs.session-token=${session}` });
  const request = { type: "request", phase: "action", headers, cookies, mutableCookies: cookies, userspaceMutableCookies: cookies };
  const later: unknown[] = [];
  const work = { route: "/api", page: "/api", incrementalCache: {}, afterContext: { after: (task: unknown) => { later.push(task); } } };
  const res = await workAsyncStorage.run(work as never, () => workUnitAsyncStorage.run(request as never, async () => {
    const r = await route(new NextRequest("http://localhost:3000/api", { method: "POST", headers, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
    const text = await r.text();
    for (const task of later) await (typeof task === "function" ? task() : task);
    return { status: r.status, text };
  }));
  return res;
}

export async function project(kind: "slides" | "page", ...files: string[]) {
  const [deck] = await db.insert(decks).values({ orgId: person.org.id, ownerId: person.user.id, kind, title: "报价", lang: "zh-CN" }).returning();
  if (files.length) await db.insert(deckSources).values(files.map((fileId) => ({ deckId: deck.id, fileId })));
  return deck.id;
}
export const GOOD = {
  slides: "<lang>zh-CN</lang>\n<data>{\"values\":[],\"charts\":[]}</data>\n<slide>\n# 保温杯报价\n</slide>\n<reply-lang>zh-CN</reply-lang>\n<reply>写好了</reply>",
  page: '<!DOCTYPE html><html lang="zh-CN"><head><title>报价</title></head><body><h1>保温杯报价</h1></body></html>\n<reply-lang>zh-CN</reply-lang>\n<reply>写好了</reply>',
};
/** One turn, and what the model was sent for it. */
export async function turn(kind: "slides" | "page", id: string, how: { message?: string; answer?: string; retryOf?: string; slideIndex?: number | null } = {}) {
  model.sent = [];
  model.answer = how.answer ?? (kind === "slides" && how.slideIndex != null ? GOOD.slides.replace("<slide>", `<slide replace="${how.slideIndex + 1}">`) : GOOD[kind]);
  const { status, text } = await ask(loaded[kind], id, { message: how.message ?? "给客户做一份报价", attachments: [], retryOf: how.retryOf ?? null, ...(how.slideIndex === undefined ? {} : { slideIndex: how.slideIndex }) });
  assert.equal(status, 200, text);
  assert.ok(model.sent.length, `the model was not called: ${text}`);
  return { prompt: model.sent.join("\n"), events: text };
}
export const call = async (name: string, args: unknown, later: (work: () => Promise<void>) => void = () => {}) => {
  const r = await connector.answer({ id: 1, method: "tools/call", params: { name, arguments: args } }, person, later) as { result: { isError?: boolean; content: { text: string }[] } };
  assert.ok(!r.result.isError, r.result.content[0].text);
  return JSON.parse(r.result.content[0].text);
};
