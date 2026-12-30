import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import LoginPage from "../app/(auth)/login/page";
import { NotFoundView } from "../components/not-found-view";
import { db } from "./db";
import { members, orgs, users } from "./db/schema";
import { LANG_COOKIE } from "./i18n/core";
import { PATH_HEADER } from "./next-path";

let me = "";
before(async () => {
  await migrated();
  const [org] = await db.insert(orgs).values({ name: "here", slug: "here" }).returning();
  const [user] = await db.insert(users).values({ email: "nobody@example.com" }).returning();
  await db.insert(members).values({ orgId: org.id, userId: user.id });
  me = user.id;
});

/** The page as someone sees it at `path`; "" is signed out. */
const at = async (path: string, who = "", lang = "zh") =>
  (await actAs(who, async () => renderToStaticMarkup(createElement("div", null, await NotFoundView())), { headers: { [PATH_HEADER]: path }, cookies: { [LANG_COOKIE]: lang }, ...(who ? {} : { session: "" }) })).value!;
const signIn = (html: string) => html.match(/href="(\/login[^"]*)"/)?.[1].replaceAll("&amp;", "&");

test("signed out, it links to sign-in, which leads back to the same address", async () => {
  for (const path of ["/slides/abc", "/slides/abc?tab=analytics&v=2", "/pages/abc?tab=analytics"]) {
    const to = new URL(signIn(await at(path))!, "http://localhost:3000");
    assert.equal(to.pathname, "/login");
    const { to: back } = await actAs(me, () => LoginPage({ searchParams: Promise.resolve(Object.fromEntries(to.searchParams)) }));
    assert.equal(back!.pathname + back!.search, path);
  }
});

test("an address of another site is not carried along", async () => {
  for (const path of ["https://evil.example/x", "//evil.example", "/\\evil.example", "/.//evil.example"]) {
    assert.equal(signIn(await at(path)), "/login", path);
    const { to } = await actAs(me, () => LoginPage({ searchParams: Promise.resolve({ next: path }) }));
    assert.equal(to!.href, "http://localhost:3000/home", path);
  }
});

test("signed in, there is no such link and the rest is the same", async () => {
  const page = await at("/slides/abc", me);
  assert.equal(signIn(page), undefined);
  assert.equal((await at("/slides/abc")).replace(/<a [^>]*href="\/login[^>]*>[^<]*<\/a>/, ""), page);
});

test("it is in both languages", async () => {
  assert.match(await at("/slides/abc"), />登录<\/a>/);
  assert.match(await at("/slides/abc", "", "en"), />Sign in<\/a>/);
});
