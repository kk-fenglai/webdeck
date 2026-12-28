import "./connector/test-env";
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { appUrl, shareUrl } from "./urls";
import { sendEmail } from "./email";
import { mailHtml } from "./markup";

const MAIL_ENDS = { sent: () => "sent", notSent: (why: string) => why, unsure: (why: string) => why };
const realFetch = globalThis.fetch;
const realEnv = { ...process.env };
afterEach(() => { globalThis.fetch = realFetch; process.env = { ...realEnv }; });

function setEnv(vars: Record<string, string | undefined>) {
  for (const [k, v] of Object.entries(vars)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
}

/** Answers every request locally and records it, so nothing leaves the machine. */
function captureFetch(reply: unknown) {
  const sent: { url: string; auth: string | null; body: Record<string, unknown> }[] = [];
  globalThis.fetch = async (input, init) => {
    const req = new Request(input, init);
    sent.push({ url: req.url, auth: req.headers.get("authorization"), body: await req.json() });
    return Response.json(reply);
  };
  return sent;
}

/** Loads a module again, because these read their variables once on import. */
let load = 0;
const fresh = <T>(path: string): Promise<T> => import(`${path}?load=${++load}`);

const AI_VARS = ["OPENAI_BASE_URL", "OPENAI_MODEL", "OPENAI_VISION_MODEL", "OPENAI_IMAGE_MODEL"];
const UNFILLED: [string, string | undefined][] = [["not set", undefined], ["empty", ""], ["only spaces", "  \t "]];

async function askAi() {
  const ai = await fresh<typeof import("./ai/client")>("./ai/client.ts");
  const sent = captureFetch({ choices: [{ message: { role: "assistant", content: "ok" } }] });
  await ai.describeImage({ system: "s", text: "t", mime: "image/png", data: new Uint8Array([1]), maxTokens: 10, signal: new AbortController().signal });
  assert.equal(sent.length, 1);
  return { ai, request: sent[0] };
}

for (const [name, value] of UNFILLED) {
  test(`AI variables ${name}: the key goes to OpenRouter with the default models`, async () => {
    setEnv({ OPENAI_API_KEY: "fake-key", ...Object.fromEntries(AI_VARS.map((k) => [k, value])) });
    const { ai, request } = await askAi();
    assert.equal(request.url, "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(request.auth, "Bearer fake-key");
    assert.equal(request.body.model, "anthropic/claude-sonnet-5.6");
    assert.equal(ai.MODEL, "anthropic/claude-sonnet-5.6");
    assert.equal(ai.IMAGE_MODEL, "google/gemini-nano-banana-3");
  });

  test(`the vision model ${name}: the main model reads pictures`, async () => {
    setEnv({ OPENAI_API_KEY: "fake-key", OPENAI_BASE_URL: undefined, OPENAI_MODEL: "main/model", OPENAI_VISION_MODEL: value });
    assert.equal((await askAi()).request.body.model, "main/model");
  });

  test(`EMAIL_FROM ${name}: mail is sent from the default address`, async () => {
    setEnv({ RESEND_API_KEY: "fake-key", EMAIL_FROM: value });
    const sent = captureFetch({ id: "1" });
    assert.equal(await sendEmail({ to: "a@example.com", subject: "s", html: mailHtml`h` }, MAIL_ENDS), "sent");
    assert.equal(sent[0].body.from, "Allpage <onboarding@resend.dev>");
  });

  test(`S3_REGION ${name}: uploads are signed for the region "auto"`, async () => {
    assert.equal(await signedRegion(value), "auto");
  });

  test(`site addresses ${name}: links use localhost`, () => {
    setEnv({ NEXT_PUBLIC_APP_URL: value, NEXT_PUBLIC_SHARE_ORIGIN: value });
    assert.equal(appUrl("/x"), "http://localhost:3000/x");
    assert.equal(shareUrl("s"), "http://localhost:3000/p/s");
  });
}

async function signedRegion(region: string | undefined) {
  setEnv({ S3_BUCKET: "b", S3_ENDPOINT: "https://s3.example.com", S3_ACCESS_KEY_ID: "fake-id", S3_SECRET_ACCESS_KEY: "fake-secret", S3_REGION: region });
  const storage = await fresh<typeof import("./storage")>("./storage.ts");
  const url = new URL(await storage.presignPut("k", "image/png", 1));
  return url.searchParams.get("X-Amz-Credential")!.split("/")[2];
}

test("filled-in values are used", async () => {
  setEnv({ OPENAI_API_KEY: "fake-key", OPENAI_BASE_URL: "https://ai.example.com/v1", OPENAI_MODEL: "main/model", OPENAI_VISION_MODEL: "vision/model", OPENAI_IMAGE_MODEL: "image/model" });
  const { ai, request } = await askAi();
  assert.equal(request.url, "https://ai.example.com/v1/chat/completions");
  assert.equal(request.body.model, "vision/model");
  assert.equal(ai.MODEL, "main/model");
  assert.equal(ai.IMAGE_MODEL, "image/model");

  setEnv({ RESEND_API_KEY: "fake-key", EMAIL_FROM: "Us <us@example.com>" });
  const mail = captureFetch({ id: "1" });
  await sendEmail({ to: "a@example.com", subject: "s", html: mailHtml`h` }, MAIL_ENDS);
  assert.equal(mail[0].body.from, "Us <us@example.com>");

  assert.equal(await signedRegion("eu-west-3"), "eu-west-3");

  setEnv({ NEXT_PUBLIC_APP_URL: "https://app.example.com/", NEXT_PUBLIC_SHARE_ORIGIN: undefined });
  assert.equal(appUrl("/x"), "https://app.example.com/x");
  assert.equal(shareUrl("s"), "https://app.example.com/p/s");
  setEnv({ NEXT_PUBLIC_SHARE_ORIGIN: "https://s.example.com" });
  assert.equal(shareUrl("s"), "https://s.example.com/p/s");
});
