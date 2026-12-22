// The slides page a public link answers with: the language the reader gets, and what is added to the stored HTML.
import { trackerScript } from "@webdeck/deck";
import { htmlLang } from "@/lib/content-lang";
import { langSwitcher, pickLang } from "@/lib/langs";
import { injectBodyEnd } from "@/lib/pages/frame";
import { slidesPrivacyNote } from "@/lib/privacy-note";
import { publicHtml } from "@/lib/public-html";
import { loadPublicationLangs, type loadPublication } from "@/lib/publish";

type Reader = {
  /** ?lang=, the language cookie and Accept-Language, in the order they count. */
  want: { param: string | null; cookie: string | undefined; header: string | null };
  email: string | null | undefined;
  /** A member of the company, whose visits are not counted. */
  owner: boolean;
};

export async function slidesPage({ pub, deck, html }: NonNullable<Awaited<ReturnType<typeof loadPublication>>>, { want, email, owner }: Reader) {
  const { slug, version } = pub;
  // primary is the published version's language: the draft may have moved on to another since
  const primary = htmlLang(html) ?? deck.lang;
  const extra = (await loadPublicationLangs(pub.id)).filter((l) => l.lang !== primary);
  const available = [primary, ...extra.map((l) => l.lang)];
  const lang = pickLang(available, want.param, want.cookie, want.header);
  const stored = extra.find((l) => l.lang === lang)?.html ?? html;
  const switcher = available.length > 1 ? langSwitcher(available, lang, `/p/${slug}`) : "";
  const tracker = trackerScript({
    endpoint: "/api/t", slug, version, owner,
    pollUrl: `/api/p/${slug}/version`,
    labels: lang.startsWith("zh") ? { updated: "幻灯片已更新", reload: "刷新" } : { updated: "These slides were updated", reload: "Reload" },
    email: email ?? undefined,
  });
  return { lang, available, html: injectBodyEnd(publicHtml(stored), `${slidesPrivacyNote({ lang, email: !!email })}${switcher}${tracker}\n`) };
}
