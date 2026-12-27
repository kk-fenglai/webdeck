// The sidebar of the app: what stands where, and the "+" that makes a new project. Not a browser: see test-studio.ts.
import { openTab } from "../test-studio";
import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext, SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { I18nProvider } from "@/components/i18n";
import { AppSidebar } from "@/components/shell/app-sidebar";
import type { Lang } from "../i18n/core";

const sidebar = (path = "/home", role = "member") => createElement(PathnameContext.Provider, { value: path },
  createElement(AppSidebar, { space: "s", spaces: [{ id: "s", name: "Sample", personal: false }], user: { name: "Ann", email: "ann@example.com", role }, logout() {} }));
const html = (lang: Lang, path = "/home", search = "", role?: string) => renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: {} as never },
  createElement(SearchParamsContext.Provider, { value: new URLSearchParams(search) as never }, createElement(I18nProvider, { lang, timeZone: "UTC", children: sidebar(path, role) }))));
const words = (s: string) => s.replace(/<[^>]+>/g, "").trim();
/** Links and buttons from the top down: what each is called, and where a link leads. */
const controls = (s: string) => [...s.matchAll(/<(a|button)\b([^>]*)>(.*?)<\/\1>/g)].map(([, , attrs, inner]) => {
  const attr = (name: string) => new RegExp(` ${name}="([^"]*)"`).exec(attrs)?.[1];
  return { name: attr("aria-label") ?? words(inner), title: attr("title"), href: attr("href"), current: attr("aria-current") === "page" };
});

test("the sidebar has the projects with their +, recent, shared and knowledge on top, and dashboard and settings with the account", () => {
  const places = ["/home?view=mine", undefined, "/home", "/home?view=shared", "/knowledge", "/dashboard", "/settings", undefined];
  for (const [lang, names] of [
    ["zh", ["我的工程", "新建工程", "最近", "分享给我的", "知识库", "看板", "设置"]],
    ["en", ["My projects", "New project", "Recent", "Shared with me", "Knowledge base", "Dashboard", "Settings"]],
  ] as const) for (const role of ["member", "admin"]) {
    const page = html(lang, "/home", "", role), all = controls(page).slice(2); // after the name of the space and the button that collapses
    assert.deepEqual(all.slice(0, 7).map((c) => c.name), names, `${lang}, ${role}`);
    assert.deepEqual(all.map((c) => c.href), places, `${lang}, ${role}`);
    assert.deepEqual(controls(page.slice(page.indexOf("</nav>"))).slice(0, 2).map((c) => c.href), ["/dashboard", "/settings"], "they stand at the bottom");
  }
});

test("the + says what it does to people who see it and to people who hear the page, and is not inside the link", () => {
  const page = html("zh");
  assert.equal(controls(page).find((c) => c.name === "新建工程")?.title, "新建工程");
  for (const [link] of page.matchAll(/<a\b.*?<\/a>/g)) assert.doesNotMatch(link, /<button/);
});

test("one row is marked, the one of the page that is open", () => {
  for (const [path, search, href] of [["/home", "", "/home"], ["/home", "view=mine", "/home?view=mine"], ["/home", "view=shared", "/home?view=shared"], ["/knowledge", "", "/knowledge"], ["/dashboard", "", "/dashboard"], ["/settings/account", "", "/settings"]])
    assert.deepEqual(controls(html("en", path, search)).filter((c) => c.current).map((c) => c.href), [href], path + search);
});

test("the + opens the window for a new project and leaves the page where it is", async () => {
  const tab = await openTab("slides", {}, { search: "?view=shared", screen: async () => sidebar() });
  assert.equal(tab.window(), null);
  await tab.press("New project");
  assert.equal(tab.window(), "New project");
  assert.deepEqual([tab.search(), tab.entries()], ["?view=shared", 1]);
});

test("on a phone the + closes the menu and opens the window", async () => {
  const tab = await openTab("slides", {}, { screen: async () => sidebar() });
  await tab.press("Collapse sidebar"); // the one of a computer, so that only the menu has these rows
  assert.doesNotMatch(tab.text(), /My projects/);
  await tab.does(() => window.dispatchEvent(new Event("shell:drawer")));
  assert.match(tab.text(), /My projects/);
  await tab.press("New project");
  assert.equal(tab.window(), "New project");
  assert.doesNotMatch(tab.text(), /My projects/);
});

test("the menu of the account opens beside dashboard and settings, and all four can be reached", async () => {
  const tab = await openTab("slides", {}, { screen: async () => sidebar() });
  assert.doesNotMatch(tab.text(), /Sign out/);
  await tab.press("AAnnSales rep");
  assert.match(tab.text(), /Dashboard.*Settings.*Sign out/);
});
