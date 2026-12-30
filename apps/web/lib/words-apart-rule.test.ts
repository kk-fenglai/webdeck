// The rule that keeps two texts of the interface from running together, and the sign-in page, where they did.
import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

before(migrated);

const cwd = fileURLToPath(new URL("..", import.meta.url));
const eslint = new ESLint({ cwd, overrideConfigFile: "lint-rules.config.mjs", allowInlineConfig: false });
const told = async (inside: string) => (await eslint.lintText(`export const A = ({ t, sp }) => <p>${inside}</p>;`, { filePath: "components/new.tsx" }))[0].messages.map((m) => m.message).join("\n");

test("two texts side by side are refused, also on two lines", async () => {
  for (const code of ['{t("一。")}{t("二。")}', '{t("一。")}\n  {t("二。")}', '{t("{n} 人", { n: 1 })}{t("二。")}', '<>{t("一。")}{t("二。")}</>']) assert.match(await told(code), /one text/, code);
});

test("texts with something between them pass", async () => {
  for (const code of ['{t("一")} {t("二")}', '{t("一")}{" "}{t("二")}', '{t("一")}{sp}{t("二")}', '{t("一")}<br />{t("二")}', '{t("一")} · {t("二")}', '<b>{t("一")}</b><i>{t("二")}</i>']) assert.equal(await told(code), "", code);
});

type Node = { props?: { children?: unknown } } | null;
const words = (node: unknown): string => (Array.isArray(node) ? node.map(words).join("") : typeof node === "string" ? node : words((node as Node)?.props?.children ?? ""));

test("the sentences on the email link page have a space between them in English and none in Chinese", async () => {
  const { default: LoginPage } = await import("../app/(auth)/login/page");
  const page = async (lang: string) => words((await actAs("", () => LoginPage({ searchParams: Promise.resolve({ mode: "link" }) }), { cookies: { lang }, session: "" })).value);
  assert.ok((await page("en")).includes("Proposals you send finally talk back. The moment a buyer opens it, you know which page they're on."));
  assert.ok((await page("zh")).includes("发出去的方案，终于有回音了。客户一打开，你就知道他停在哪一页。"));
});
