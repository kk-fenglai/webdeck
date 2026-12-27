// The home page before and after signing in: the buttons for getting in lead a signed-in person straight to their projects.
import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before, mock } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createElement, type ComponentType } from "react";
import { encode } from "next-auth/jwt";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { I18nProvider } from "@/components/i18n";
import { db } from "./db";
import { users } from "./db/schema";
import { markup } from "./test-markup";
import type { Lang } from "./i18n/core";

// the page's style sheet means nothing here
createRequire(import.meta.url).extensions[".css"] = () => {};
before(async () => {
  await migrated();
  await db.insert(users).values({ id: "zhou", email: "zhou@example.com", name: "Zhou Qing", sessionVersion: 2 });
});
const session = (sessionVersion: number) => encode({ token: { sub: "zhou", sessionVersion }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" });

/** What the server sends to someone with this sign-in, "" for none, and how often it asked the database. */
<<<<<<< HEAD
async function home(lang: Lang, signIn: string) {
  const { default: Home } = await import("../app/page");
  const asked = mock.method(db, "select");
=======
async function home(lang: Lang, signIn: string, select?: typeof db.select) {
  const { default: Home } = await import("../app/page");
  const asked = mock.method(db, "select", select);
>>>>>>> 30147819330acd1d635ded48dcc8e048f9f5f33b
  try {
    const { value } = await actAs("", () => Home(), { session: signIn, cookies: { lang } });
    const html = await markup(createElement(AppRouterContext.Provider, { value: {} as never }, createElement(I18nProvider as ComponentType<{ lang: Lang; timeZone: string }>, { lang, timeZone: "UTC" }, value)));
    const links = [...html.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/g)].map(([, href, inner]) => [inner.replace(/<[^>]+>/g, "").replace("• ", "").trim(), href]);
    return { html, asked: asked.mock.callCount(), to: (path: string) => links.filter(([, href]) => href.startsWith(path)) };
  } finally { asked.mock.restore(); }
}

const WORDS = {
  zh: { signIn: "登录", start: "免费开始", have: "已有账号？登录", signUp: "注册", enter: "进入工作台", kept: ["试一试", "去试试", "注册试用"] },
  en: { signIn: "Sign in", start: "Start free", have: "Have an account? Sign in", signUp: "Sign up", enter: "Open workspace", kept: ["Try it", "Try it", "Try it free"] },
} as const;
for (const lang of ["zh", "en"] as const) {
  const w = WORDS[lang];
  const outside = [[w.signIn, "/login"], [w.start, "/login?mode=register"], [w.start, "/login?mode=register"], [w.start, "/login?mode=register"], [w.have, "/login"], [w.signIn, "/login"], [w.signUp, "/login?mode=register"]];
  const gettingIn = (links: string[][]) => links.filter(([name]) => [w.signIn, w.start, w.have, w.signUp].includes(name as never));

  test(`${lang}: signed out, the home page is as it was and the database is not asked`, async () => {
    const page = await home(lang, "");
    assert.deepEqual(gettingIn(page.to("/login")), outside);
    assert.deepEqual([page.to("/home"), page.html.includes(w.enter), page.asked], [[], false, 0]);
  });

  test(`${lang}: signed in, every button for getting in opens the workspace, once in each place, and the page does not say who it is`, async () => {
    const page = await home(lang, await session(2));
    assert.deepEqual(page.to("/home"), Array(4).fill([w.enter, "/home"]), "the bar, the top, why Allpage, and the footer");
    assert.deepEqual(gettingIn(page.to("/login")), []);
    for (const name of w.kept) assert.ok(page.to("/login").some(([n]) => n === name), name);
    assert.doesNotMatch(page.html, /Zhou|zhou/);
  });

  test(`${lang}: a sign-in that no longer counts is signed out`, async () => {
    assert.deepEqual(gettingIn((await home(lang, await session(1))).to("/login")), outside);
  });
<<<<<<< HEAD
=======

  test(`${lang}: signed in while the database fails, the home page still opens, signed out, and the log says why without saying who`, async () => {
    const log = mock.method(console, "error", () => {});
    try {
      const failing = () => { throw Object.assign(new Error("no answer for zhou@example.com"), { code: "ECONNREFUSED" }); };
      const page = await home(lang, await session(2), failing as never);
      assert.deepEqual([gettingIn(page.to("/login")), page.to("/home"), page.asked], [outside, [], 1]);
      const lines = log.mock.calls.map((c) => c.arguments.join(" "));
      assert.equal(lines.length, 1);
      assert.match(lines[0], /^\[webdeck\] home page sign-in .*"code":"ECONNREFUSED"/);
      assert.doesNotMatch(lines[0], /zhou/i);
    } finally { log.mock.restore(); }
  });
>>>>>>> 30147819330acd1d635ded48dcc8e048f9f5f33b
}
