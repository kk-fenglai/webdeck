// The rule that keeps the next mail or message from linking straight to a studio: signed out, its owner would be taken for a customer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

const cwd = fileURLToPath(new URL("..", import.meta.url));
const eslint = new ESLint({ cwd, overrideConfigFile: "lint-rules.config.mjs", allowInlineConfig: false });
const told = async (code: string) => (await eslint.lintText(code, { filePath: "lib/new.ts" }))[0].messages.map((m) => m.message).join("\n");

test("a whole address of a studio is refused, with what to use", async () => {
  for (const code of [
    "export const a = (deck) => appUrl(projectHref(deck));",
    "export const a = (deck) => appUrl(`${projectHref(deck)}?tab=analytics`);",
    "export const a = (deck) => appUrl(`/${deck.page ? \"pages\" : \"slides\"}/${deck.id}?tab=analytics`);",
    "export const a = (id) => appUrl(`/slides/${id}`);",
    "export const a = (id) => appUrl(\"/pages/\" + id);",
    "export const a = (deck) => { const to = projectHref(deck); return appUrl(to); };",
    "export const a = (deck) => appUrl() + projectHref(deck);",
    "export const a = (deck) => `${appUrl()}${projectHref(deck)}`;",
    "export const a = (deck) => new URL(projectHref(deck), appUrl()).href;",
    "export const a = (site, id) => `${site}/slides/${id}`;",
    "export const a = (site, id) => site + \"/pages/\" + id;",
  ]) assert.match(await told(code), /studioUrl/, code);
});

test("a link that signs in first passes, and so do addresses within the site and of other pages", async () => {
  for (const code of [
    "export const a = (deck) => appUrl(loginUrl(projectHref(deck)));",
    "export const a = (deck) => appUrl(loginUrl(`${projectHref(deck)}?tab=analytics`));",
    "export const a = (deck) => studioUrl(deck, \"?tab=analytics\");",
    "export const a = (id) => redirect(`/slides/${id}?tab=publish`);",
    "export const a = (token) => appUrl(`/api/pages/doc/${token}`);",
    "export const a = () => appUrl(\"/settings/balance\");",
  ]) assert.equal(await told(code), "", code);
});
