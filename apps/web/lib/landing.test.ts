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
async function home(lang: Lang, signIn: string, select: () => unknown = db.select.bind(db)) {
  const { default: Home } = await import("../app/page");
  const asked = mock.method(db, "select", select as typeof db.select);
  try {
    const { value } = await actAs("", () => Home(), { session: signIn, cookies: { lang } });
    const html = await markup(createElement(AppRouterContext.Provider, { value: {} as never }, createElement(I18nProvider as ComponentType<{ lang: Lang; timeZone: string }>, { lang, timeZone: "UTC" }, value)));
    const links = [...html.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/g)].map(([, href, inner]) => [inner.replace(/<[^>]+>/g, "").replace("• ", "").trim(), href]);
    return { html, asked: asked.mock.callCount(), to: (path: string) => links.filter(([, href]) => href.startsWith(path)) };
  } finally { asked.mock.restore(); }
}

const WORDS = {
  zh: { signIn: "登录", start: "免费开始", have: "已有账号？登录", signUp: "注册", enter: "进入工作台", free: "目前免费，不用绑卡。", kept: ["试一试", "去试试", "注册试用"] },
  en: { signIn: "Sign in", start: "Start free", have: "Have an account? Sign in", signUp: "Sign up", enter: "Open workspace", free: "Free for now. No card needed.", kept: ["Try it", "Try it", "Try it free"] },
} as const;
const withBilling = async <T>(enabled: string | undefined, fn: () => Promise<T>) => {
  const prev = process.env.BILLING_ENABLED;
  if (enabled === undefined) delete process.env.BILLING_ENABLED;
  else process.env.BILLING_ENABLED = enabled;
  try { return await fn(); } finally {
    if (prev === undefined) delete process.env.BILLING_ENABLED;
    else process.env.BILLING_ENABLED = prev;
  }
};
for (const lang of ["zh", "en"] as const) {
  const w = WORDS[lang];
  const outside = [[w.signIn, "/login"], [w.start, "/login?mode=register"], [w.start, "/login?mode=register"], [w.start, "/login?mode=register"], [w.have, "/login"], [w.signIn, "/login"], [w.signUp, "/login?mode=register"]];
  const gettingIn = (links: string[][]) => links.filter(([name]) => [w.signIn, w.start, w.have, w.signUp].includes(name as never));

  test(`${lang}: signed out, the home page is as it was and the database is not asked`, async () => {
    const page = await home(lang, "");
    assert.deepEqual(gettingIn(page.to("/login")), outside);
    assert.deepEqual([page.to("/home"), page.html.includes(w.enter), page.asked], [[], false, 0]);
  });

  test(`${lang}: free notice shows next to Start free only when signed out and billing() is off`, async () => {
    const freeOff = await withBilling(undefined, () => home(lang, ""));
    assert.equal(freeOff.html.split(w.free).length - 1, 1, "shown once when signed out and billing is off");
    const heroIdx = freeOff.html.indexOf("hero-cta");
    const freeIdx = freeOff.html.indexOf(w.free);
    assert.ok(heroIdx > -1 && freeIdx > heroIdx && freeIdx - heroIdx < 400, "placed beside the hero Start free CTA");

    const billingOn = await withBilling("1", () => home(lang, ""));
    assert.equal(billingOn.html.includes(w.free), false, "hidden when billing() is on");

    const signedInOff = await withBilling(undefined, async () => home(lang, await session(2)));
    assert.equal(signedInOff.html.includes(w.free), false, "hidden when signed in and billing() is off");

    const signedInOn = await withBilling("1", async () => home(lang, await session(2)));
    assert.equal(signedInOn.html.includes(w.free), false, "hidden when signed in and billing() is on");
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

  test(`${lang}: signed in while the database fails, the home page still opens, signed out, and the log says why without saying who`, async () => {
    const log = mock.method(console, "error", () => {});
    try {
      const failing = () => { throw Object.assign(new Error("no answer for zhou@example.com"), { code: "ECONNREFUSED" }); };
      const page = await home(lang, await session(2), failing);
      assert.deepEqual([gettingIn(page.to("/login")), page.to("/home"), page.asked], [outside, [], 1]);
      const lines = log.mock.calls.map((c) => c.arguments.join(" "));
      assert.equal(lines.length, 1);
      assert.match(lines[0], /^\[webdeck\] home page sign-in .*"code":"ECONNREFUSED"/);
      assert.doesNotMatch(lines[0], /zhou/i);
    } finally { log.mock.restore(); }
  });
}
