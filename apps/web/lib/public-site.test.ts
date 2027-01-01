// What search engines and AI search are told about Allpage, and that nothing customers make is ever in it.
process.env.NEXT_PUBLIC_APP_URL = "https://allpage.example";
import { migrated } from "./db/test-db";
import { actAs } from "./test-session";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentProps, type ComponentType } from "react";
import { renderToString } from "react-dom/server";
import { unstable_doesMiddlewareMatch as goesThrough } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { JsonLd } from "@/components/json-ld";
import { SiteLink } from "@/components/site-link";
import { I18nProvider } from "@/components/i18n";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import nextConfig from "../next.config";
import { config, proxy } from "../proxy";
import { db } from "./db";
import { decks, orgs, users } from "./db/schema";
import { GUIDES } from "./guides";
import { addressIn, behindChinese, LANG_HEADER } from "./i18n/address";
import { getLang } from "./i18n/server";
import { guideJsonLd, guidePage, HOME, homeJsonLd, llmsText, PUBLIC_PAGES, publicMetadata, robotsRules, sitemapEntries, siteMetadata } from "./public-site";
import { createPageVersion, publishDeck } from "./publish";

const SITE = "https://allpage.example";
const PATHS = ["/", ...GUIDES.map((g) => `/guides/${g.slug}`)];
const ADDRESSES = PATHS.flatMap((p) => [SITE + p, `${SITE}/zh${p === "/" ? "" : p}`]);

beforeEach(() => { delete process.env.VERCEL; delete process.env.VERCEL_ENV; });
const onPreview = <T>(run: () => T) => { process.env.VERCEL = "1"; process.env.VERCEL_ENV = "preview"; return run(); };

const everything = () => JSON.stringify([
  sitemapEntries(), robotsRules(), llmsText(),
  ...(["en", "zh"] as const).flatMap((lang) => [homeJsonLd(lang), publicMetadata(HOME, lang), siteMetadata(lang), ...GUIDES.flatMap((g) => [guideJsonLd(g, lang), publicMetadata(guidePage(g), lang)])]),
]);

test("the sitemap has the home page and every guide in both languages, nothing else, and no made-up dates", () => {
  assert.deepEqual(sitemapEntries().map((e) => e.url).sort(), [...ADDRESSES].sort());
  for (const entry of sitemapEntries()) assert.equal(entry.lastModified, undefined);
});

test("nothing customers make gets to search engines: not into the sitemap, llms.txt, a page's head or its structured data, and their links say noindex", async () => {
  await migrated();
  const link = await import("../app/p/[slug]/route");
  await db.insert(users).values({ id: "lin", email: "lin@example.com" });
  const [org] = await db.insert(orgs).values({ id: "org", slug: "secret-space", name: "Secret Space" }).returning();
  const before = everything(), slugs: string[] = [];
  for (const kind of ["slides", "page"] as const) {
    const [deck] = await db.insert(decks).values({ orgId: "org", ownerId: "lin", kind, title: "Secret Offer", customerName: "Secret Buyer", lang: "en", theme: "vault", markdown: kind === "page" ? "" : "# Secret Offer" }).returning();
    if (kind === "page") deck.currentVersionId = (await createPageVersion(deck, "<!DOCTYPE html><html><head><title>Secret Offer</title></head><body>x</body></html>", "lin", "", null)).versionId;
    slugs.push((await publishDeck(deck, org, "lin")).slug);
  }
  const after = everything();
  assert.equal(after, before);
  for (const secret of [...slugs, "Secret", "secret-space", "/p/"]) assert.ok(!after.includes(secret), secret);
  // schema.org is where the words of structured data are defined
  for (const [url] of after.matchAll(/https?:\/\/[^\s"\\)]+/g)) {
    assert.ok([...ADDRESSES, SITE, "https://schema.org", `${SITE}/sitemap.xml`, `${SITE}/landing/share.png`, `${SITE}/#organization`, `${SITE}/#website`].includes(url), url);
  }
  for (const slug of [...slugs, "no-such-link"]) {
    const { value } = await actAs("", () => link.GET(new NextRequest(`http://localhost:3000/p/${slug}`), { params: Promise.resolve({ slug }) }), { session: "" });
    assert.equal(value!.status, slugs.includes(slug) ? 200 : 404);
    assert.match(value!.headers.get("x-robots-tag")!, /noindex/);
    if (slug === slugs[0]) assert.match(await value!.text(), /<meta property="og:title" content="Secret Offer">/, "a chat app still shows what the link is");
  }
});

test("a page is noindex until it says it is public, and so is every answer of the API", async () => {
  assert.deepEqual(siteMetadata("en").robots, { index: false });
  assert.deepEqual(publicMetadata(HOME, "en").robots, { index: true, follow: true });
  const api = (await nextConfig.headers!()).find((h) => h.source === "/api/:path*");
  assert.deepEqual(api?.headers, [{ key: "X-Robots-Tag", value: "noindex" }]);
});

test("robots.txt lets every crawler read the public pages and the noindex of shared links, sign-in and invitations", () => {
  const { rules, sitemap } = robotsRules();
  assert.equal(sitemap, `${SITE}/sitemap.xml`);
  assert.ok(!Array.isArray(rules));
  assert.equal(rules.userAgent, "*");
  const longest = (list: string | string[] | undefined, path: string) => Math.max(-1, ...[list ?? []].flat().filter((p) => path.startsWith(p)).map((p) => p.length));
  const may = (path: string) => longest(rules.allow, path) >= longest(rules.disallow, path);
  for (const path of [...PATHS, "/zh", "/zh/guides/x", "/llms.txt", "/p/abc", "/api/pages/doc/t", "/api/pages/img/t", "/login", "/onboarding", "/landing/share.png", "/_next/static/x.js"]) assert.ok(may(path), path);
  for (const path of ["/home", "/dashboard", "/knowledge", "/settings/account", "/slides/abc", "/pages/abc", "/api/mcp", "/api/decks/x/pdf"]) assert.ok(!may(path), path);
});

test("a public page names itself in the language it is read in, and its other language", () => {
  for (const page of PUBLIC_PAGES) {
    const en = SITE + page.path, zh = SITE + addressIn("zh", page.path);
    for (const lang of ["en", "zh"] as const) {
      const { alternates, openGraph, twitter } = publicMetadata(page, lang), own = lang === "en" ? en : zh;
      assert.deepEqual(alternates, { canonical: own, languages: { en, zh, "x-default": en } });
      assert.equal(openGraph!.url, own);
      assert.deepEqual([openGraph!.title, twitter!.title, openGraph!.description], [page.title[lang], page.title[lang], page.description[lang]]);
    }
  }
});

test("a preview does not pass itself off as the site, whatever address it was given", () => {
  for (const page of PUBLIC_PAGES) {
    const head = onPreview(() => publicMetadata(page, "en"));
    assert.deepEqual([head.robots, head.alternates, head.openGraph!.url], [undefined, undefined, undefined], "noindex from the layout stays");
  }
  assert.deepEqual(onPreview(() => [sitemapEntries(), llmsText(), homeJsonLd("en"), guideJsonLd(GUIDES[0], "en"), robotsRules().sitemap]), [[], null, null, null, undefined]);
  process.env.VERCEL_ENV = "production";
  assert.equal(sitemapEntries().length, ADDRESSES.length);
});

test("structured data stays inside its script, and llms.txt is in English but for the Chinese titles", () => {
  const html = renderToString(createElement(JsonLd, { data: { a: "</script><b>\"x\"" } }));
  assert.equal(html.match(/<\/script/g)!.length, 1);
  assert.deepEqual(JSON.parse(html.match(/>(.*)<\/script>$/)![1]), { a: "</script><b>\"x\"" });
  const [english, chinese] = llmsText()!.split("## 中文");
  assert.doesNotMatch(english, /[一-鿿]/);
  assert.match(chinese, /\/zh\/guides\//);
  assert.doesNotMatch(JSON.stringify([homeJsonLd("en"), guideJsonLd(GUIDES[0], "en")]), /[一-鿿]|"(aggregateRating|review|offers|price)"/);
});

test("a Chinese address is the same page in Chinese, whatever the reader's own language, and no other page has one", async () => {
  for (const path of PATHS) {
    const at = addressIn("zh", path)!;
    assert.equal(behindChinese(at), path);
    assert.ok(goesThrough({ config, url: SITE + at }), at);
    const answer = proxy(new NextRequest(SITE + at));
    assert.equal(answer.headers.get("x-middleware-rewrite"), SITE + path);
    assert.equal(answer.headers.get(`x-middleware-request-${LANG_HEADER}`), "zh");
  }
  for (const path of ["/zh/home", "/zh/login", "/zh/p/abc", "/zh/guides/a/b", "/zhx"]) assert.equal(behindChinese(path), null, path);
  const lang = async (headers: Record<string, string>, cookies = {}) => (await actAs("", () => getLang(), { session: "", headers, cookies })).value;
  assert.equal(await lang({ [LANG_HEADER]: "zh", "accept-language": "en" }, { lang: "en" }), "zh");
  assert.equal(await lang({}), "en", "a crawler names no language");
  assert.equal(await lang({ "accept-language": "zh-CN" }), "zh");
});

test("links on a Chinese address stay on Chinese addresses, and elsewhere they are as they were", () => {
  const href = (to: string, byAddress: boolean) => renderToString(createElement(AppRouterContext.Provider, { value: {} as never },
    createElement(I18nProvider as ComponentType<Partial<ComponentProps<typeof I18nProvider>>>, { lang: "zh", timeZone: "UTC", byAddress }, createElement(SiteLink as ComponentType<{ href: string }>, { href: to }, "x")))).match(/href="([^"]*)"/)![1];
  assert.deepEqual(["/", "/guides/a", "/login?mode=register"].map((to) => href(to, true)), ["/zh", "/zh/guides/a", "/login?mode=register"]);
  assert.deepEqual(["/", "/guides/a", "/login"].map((to) => href(to, false)), ["/", "/guides/a", "/login"]);
});

test("llms.txt and home structured data include the four new FAQ entries", () => {
  const llms = llmsText()!;
  const newFaqEn = [
    ["Who can open my link?", "You decide. When you publish, you can set a password or ask for an email first. To make, publish and see who read it, you sign in to your account."],
    ["Do buyers know their reading is recorded?", "A line at the foot of the page says what is recorded. In slides it is at the end of the scroll and hidden while presenting. On free pages it stays at the bottom of the window."],
    ["Could cost prices in my spreadsheet end up in the proposal?", "When an Excel or CSV file has columns such as cost or margin, the AI asks before it starts. For a customer, choose to leave them out. Still read it through before you send."],
    ["Can I write with my own ChatGPT or Claude?", "Yes. Copy the address from your account page into Claude or ChatGPT, sign in to Allpage and agree. Writing this way is free. With a lot of material it may offer to let Allpage write it. That costs money and starts only if you agree."],
  ];
  for (const [q, a] of newFaqEn) {
    assert.ok(llms.includes(`### ${q}`), `llms.txt missing question: ${q}`);
    assert.ok(llms.includes(a), `llms.txt missing answer: ${a}`);
  }
  for (const lang of ["en", "zh"] as const) {
    const graph = (homeJsonLd(lang) as { "@graph": Array<{ "@type": string; mainEntity?: unknown[] }> })["@graph"];
    const faqNode = graph.find((n) => n["@type"] === "FAQPage");
    assert.equal(faqNode?.mainEntity?.length, 8, `expected 8 FAQ entries in ${lang} JSON-LD`);
  }
});
