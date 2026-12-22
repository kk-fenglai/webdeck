// The rule that keeps the next route or component from showing made content as WebDeck's own page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

const cwd = fileURLToPath(new URL("..", import.meta.url));
const eslint = new ESLint({ cwd, overrideConfigFile: "lint-rules.config.mjs", allowInlineConfig: false });
const told = async (filePath: string, code: string) => (await eslint.lintText(code, { filePath }))[0].messages.map((m) => m.message).join("\n");

const ROUTE = "app/api/new/route.ts", COMPONENT = "components/new.tsx";

test("the ways to show made content as WebDeck's own page are refused, each with what to use", async () => {
  for (const [file, code, use] of [
    [ROUTE, 'export const GET = () => new Response("<p>", { headers: { "content-type": "text/html; charset=utf-8" } });', "@/lib/html-response"],
    [ROUTE, 'export const GET = (f: { mime: string }) => new Response("", { headers: { "Content-Type": f.mime } });', "fileResponse"],
    [ROUTE, 'export const GET = (f: { mime: string }) => { const h = new Headers(); h.set("content-type", f.mime); return new Response("", { headers: h }); };', "fileResponse"],
    [ROUTE, "export const page = (src: string) => `<iframe src=\"${src}\"></iframe>`;", "slidesReader"],
    [COMPONENT, "export const A = ({ h }: { h: string }) => <iframe srcDoc={h} />;", "sealSlides"],
    [COMPONENT, "export const A = ({ h }: { h: string }) => <div dangerouslySetInnerHTML={{ __html: h }} />;", "ContentFrame"],
    [COMPONENT, "export const a = (e: HTMLElement, h: string) => { e.innerHTML = h; };", "ContentFrame"],
    [COMPONENT, 'export const a = () => document.createElement("iframe");', "ContentFrame"],
  ]) assert.ok((await told(file, code)).includes(use), code);
});

test("answers with a fixed type and ContentFrame pass", async () => {
  assert.equal(await told(ROUTE, 'export const GET = () => new Response("", { headers: { "content-type": "text/css; charset=utf-8" } });'), "");
  assert.equal(await told(COMPONENT, 'import { ContentFrame } from "@/components/content-frame";\nexport const A = () => <ContentFrame src="/api/x" title="x" />;'), "");
});
