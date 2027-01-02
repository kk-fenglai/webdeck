// The slides page a public link answers with: the language the reader gets, and what goes around the stored HTML.
import { trackerScript } from "@webdeck/deck";
import { htmlLang, slidesLang } from "@/lib/content-lang";
import { langSwitcher, pickLang } from "@/lib/langs";
import { slidesPrivacyNote } from "@/lib/privacy-note";
import { inLang, namedAs, publicHtml } from "@/lib/public-html";
import { loadPublicationLangs, type loadPublication } from "@/lib/publish";
import { slidesReader } from "@/lib/slides/frame";
import { hydrateDeckHtml } from "@/lib/slides/images";

type Reader = {
  /** ?lang=, the language cookie and Accept-Language, in the order they count. */
  want: { param: string | null; cookie: string | undefined; header: string | null };
  email: string | null | undefined;
  /** The pass for this visit, or null for a member of the company, whose visits are not counted. */
  visit: string | null;
};

export async function slidesPage({ pub, deck, title, html, markdown, data }: NonNullable<Awaited<ReturnType<typeof loadPublication>>>, { want, email, visit }: Reader) {
  const { slug, version } = pub;
  // primary is the published version's language: the draft may have moved on to another since
  const primary = slidesLang({ html, markdown }, deck.lang);
  const named = htmlLang(html);
  const extra = (await loadPublicationLangs(pub.id)).filter((l) => l.lang !== primary);
  const available = [primary, ...extra.map((l) => l.lang)];
  // a link or a cookie from when the page went by the language it wrongly names still means the page itself
  const meant = (l: string) => (l === named && !available.includes(l) ? primary : l);
  const lang = pickLang(available, want.param && meant(want.param), want.cookie && meant(want.cookie), want.header);
  const translation = extra.find((l) => l.lang === lang)?.html;
  const stored = translation ? namedAs(html, translation) : (named === primary ? html : inLang(html, primary));
  const switcher = available.length > 1 ? langSwitcher(available, lang, `/p/${slug}`) : "";
  const tracker = trackerScript({
    endpoint: `/p/${slug}/visit`, visit, version,
    pollUrl: `/api/p/${slug}/version`,
    labels: lang.startsWith("zh") ? { updated: "幻灯片已更新", reload: "刷新" } : { updated: "These slides were updated", reload: "Reload" },
  });
  const body = await hydrateDeckHtml(publicHtml(stored, data), deck.id, { pub: pub.id, stripNotes: true });
  return { lang, available, html: slidesReader({ html: body, lang, title, langs: available, end: slidesPrivacyNote({ lang, email: !!email }) + switcher, head: tracker }) };
}
