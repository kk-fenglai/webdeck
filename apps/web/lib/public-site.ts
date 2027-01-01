// What search engines and AI search are told about Allpage: page heads, structured data, sitemap.xml, robots.txt, llms.txt.
// All of it comes from the list of public pages below and from words already on them. Nothing here may read the database:
// what customers make must never be in it (public-site.test.ts).
import type { Metadata, MetadataRoute } from "next";
import { GUIDES, guideText, type Guide } from "@/lib/guides";
import { addressIn } from "@/lib/i18n/address";
import { translate, type Lang } from "@/lib/i18n/core";
import { FAQ, HERO, SERVICES } from "@/lib/landing-text";
import { appUrl, isLiveSite } from "@/lib/urls";

type Words = Record<Lang, string>;
type PublicPage = { path: string; title: Words; description: Words };

const LANGS: Lang[] = ["en", "zh"];
const inBoth = (words: (lang: Lang) => string): Words => ({ en: words("en"), zh: words("zh") });

const DESCRIPTION: Words = {
  en: "Export proposals: written from one sentence, sent as one link, every page timed.",
  zh: "外贸方案：一句话生成、一个链接发出、每一页都知道客户看了多久。",
};
export const HOME: PublicPage = {
  path: "/",
  title: { en: "Allpage — export proposals sent as one link", zh: "Allpage — 一个链接发出的外贸方案" },
  description: DESCRIPTION,
};
export const guidePage = (guide: Guide): PublicPage => ({
  path: `/guides/${guide.slug}`, title: guide.title, description: inBoth((lang) => guideText(guide.intro, lang)),
});
export const PRIVACY: PublicPage = {
  path: "/privacy",
  title: { en: "Privacy Policy", zh: "隐私政策" },
  description: {
    en: "What Allpage stores, why, who receives it, how long it is kept, and what you can do.",
    zh: "Allpage 保存什么、为什么保存、交给谁、保存多久，以及你能做什么。",
  },
};
export const TERMS: PublicPage = {
  path: "/terms",
  title: { en: "Terms of Use", zh: "使用条款" },
  description: {
    en: "The terms for using Allpage, including your content, AI writing, links, balance and refunds.",
    zh: "使用 Allpage 的条款，包括你的内容、AI 代写、链接、余额和退款。",
  },
};
/** Every page that may be found through a search. */
export const PUBLIC_PAGES: PublicPage[] = [HOME, ...GUIDES.map(guidePage), PRIVACY, TERMS];

const urlOf = (page: PublicPage, lang: Lang) => appUrl(addressIn(lang, page.path) as `/${string}`);
/** The page in each language; x-default goes by the reader's own. */
const languages = (page: PublicPage) => ({ en: urlOf(page, "en"), zh: urlOf(page, "zh"), "x-default": urlOf(page, "en") });
const shareImage = () => ({ url: appUrl("/landing/share.png"), width: 1200, height: 630, alt: "Allpage" });

/** The head of a page that does not say otherwise: not for search engines. A public page says so with publicMetadata. */
export const siteMetadata = (lang: Lang): Metadata => ({
  title: { default: "Allpage", template: "%s · Allpage" },
  description: DESCRIPTION[lang],
  robots: { index: false },
});

/** The head of a public page. Its canonical address is the one that always shows the language it is being read in. */
export function publicMetadata(page: PublicPage, lang: Lang): Metadata {
  const title = page.title[lang], description = page.description[lang];
  const card = { title, description, images: [shareImage()] };
  const live = isLiveSite();
  return {
    title: page === HOME ? { absolute: title } : title,
    description,
    openGraph: {
      ...card, type: page === HOME ? "website" : "article", siteName: "Allpage",
      locale: lang === "zh" ? "zh_CN" : "en_US", ...(live ? { url: urlOf(page, lang) } : {}),
    },
    twitter: { ...card, card: "summary_large_image" },
    ...(live ? { robots: { index: true, follow: true }, alternates: { canonical: urlOf(page, lang), languages: languages(page) } } : {}),
  };
}

const htmlLang = (lang: Lang) => (lang === "zh" ? "zh-CN" : "en");
const org = () => ({ "@id": appUrl("/#organization") });
const graph = (...nodes: object[]) => (isLiveSite() ? { "@context": "https://schema.org", "@graph": nodes } : null);
const organization = () => ({ "@type": "Organization", ...org(), name: "Allpage", url: appUrl("/") });

export function homeJsonLd(lang: Lang) {
  const url = urlOf(HOME, lang), description = HOME.description[lang], inLanguage = htmlLang(lang);
  const t = (key: string) => translate(lang, key);
  return graph(
    organization(),
    { "@type": "WebSite", "@id": appUrl("/#website"), name: "Allpage", url: appUrl("/"), inLanguage: LANGS.map(htmlLang), publisher: org() },
    {
      "@type": "SoftwareApplication", name: "Allpage", url, description, inLanguage, applicationCategory: "BusinessApplication", operatingSystem: "Web",
      featureList: SERVICES.map((s) => t(s.title)), publisher: org(),
    },
    { "@type": "FAQPage", url, inLanguage, mainEntity: FAQ.map((f) => ({ "@type": "Question", name: t(f.q), acceptedAnswer: { "@type": "Answer", text: t(f.a) } })) },
  );
}

export function guideJsonLd(guide: Guide, lang: Lang) {
  const page = guidePage(guide), url = urlOf(page, lang), headline = page.title[lang];
  return graph(
    organization(),
    { "@type": "Article", headline, description: page.description[lang], url, mainEntityOfPage: url, inLanguage: htmlLang(lang), image: shareImage().url, author: org(), publisher: org() },
    {
      "@type": "BreadcrumbList",
      itemListElement: [{ name: "Allpage", item: urlOf(HOME, lang) }, { name: headline, item: url }].map((crumb, i) => ({ "@type": "ListItem", position: i + 1, ...crumb })),
    },
  );
}

/** Without dates: when a page last changed is not recorded anywhere. */
export const sitemapEntries = (): MetadataRoute.Sitemap =>
  isLiveSite() ? PUBLIC_PAGES.flatMap((page) => LANGS.map((lang) => ({ url: urlOf(page, lang), alternates: { languages: languages(page) } }))) : [];

/**
 * The signed-in pages only lead to signing in, so nobody need fetch them. Shared links (/p/…), the documents and pictures inside
 * them, sign-in and invitations answer with noindex instead, which a crawler can only read when it may fetch them.
 */
export const robotsRules = (): MetadataRoute.Robots => ({
  rules: {
    userAgent: "*",
    allow: ["/", "/api/pages/doc/", "/api/pages/img/"],
    disallow: ["/api/", "/home", "/dashboard", "/knowledge", "/settings", "/slides", "/pages/"],
  },
  ...(isLiveSite() ? { sitemap: appUrl("/sitemap.xml") } : {}),
});

/** llms.txt (llmstxt.org): what Allpage is, in the words of its pages, and where they are. Null where this is not the live site. */
export function llmsText(): string | null {
  if (!isLiveSite()) return null;
  const t = (key: string) => translate("en", key);
  const link = (page: PublicPage, lang: Lang) => `- [${page.title[lang]}](${urlOf(page, lang)}): ${page.description[lang]}`;
  const guides = (kind: Guide["kind"]) => GUIDES.filter((g) => g.kind === kind).map((g) => link(guidePage(g), "en"));
  return [
    "# Allpage", `> ${HOME.description.en}`, t(HERO),
    "## What it does", SERVICES.map((s) => `- ${t(s.title)}: ${t(s.body)}`).join("\n"),
    "## Questions and answers", ...FAQ.flatMap((f) => [`### ${t(f.q)}`, t(f.a)]),
    "## Pages", [HOME, PRIVACY, TERMS].map((page) => link(page, "en")).join("\n"),
    "## Guides", guides("guide").join("\n"),
    "## Examples", guides("example").join("\n"),
    "## 中文", PUBLIC_PAGES.map((page) => link(page, "zh")).join("\n"),
  ].join("\n\n") + "\n";
}
