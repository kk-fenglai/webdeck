import test from "node:test";
import assert from "node:assert/strict";
import { msg } from "@/lib/i18n/errors";
import { continuedIn, pdfRefusal } from "./pdf-client";

const answer = (body: string | null, status: number, type?: string) => new Response(body, { status, headers: type ? { "content-type": type } : {} });

test("a PDF is not refused", async () => {
  assert.equal(await pdfRefusal(answer("%PDF-1.4", 200, "application/pdf")), null);
});

test("the slides that went on on the next page are in the answer", () => {
  assert.deepEqual(continuedIn(new Response("", { headers: { "x-continued-slides": "3,12" } })), [3, 12]);
  assert.deepEqual(continuedIn(new Response("", { headers: { "x-continued-slides": "" } })), []);
  assert.deepEqual(continuedIn(new Response("")), []);
});

test("every other answer to a PDF export has a reason to read, also one the site never wrote", async () => {
  const json = (error: unknown, status: number) => answer(JSON.stringify({ error }), status, "application/json");
  assert.deepEqual(await pdfRefusal(answer(null, 500)), msg("pdf.failed"), "the function crashed: an empty 500");
  assert.deepEqual(await pdfRefusal(answer("<h1>FUNCTION_INVOCATION_FAILED</h1>", 502, "text/html")), msg("pdf.failed"));
  assert.deepEqual(await pdfRefusal(answer("An error occurred", 504, "text/plain")), msg("pdf.slow"), "stopped at maxDuration");
  assert.deepEqual(await pdfRefusal(json(msg("pdf.failed"), 500)), msg("pdf.failed"));
  assert.deepEqual(await pdfRefusal(json("forbidden", 403)), msg("forbidden"));
  assert.deepEqual(await pdfRefusal(json(msg("slides.missing"), 404)), msg("slides.missing"));
  assert.deepEqual(await pdfRefusal(answer("<html>", 200, "text/html")), msg("pdf.failed"));
  const login = answer("<html>", 200, "text/html");
  Object.defineProperty(login, "redirected", { value: true });
  assert.deepEqual(await pdfRefusal(login), msg("unauthorized"));
});
