import { notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { decks, deckTranslations, deckVersions, publicationLangs, publications } from "@/lib/db/schema";
import { requireMembership } from "@/lib/tenant";
import { spaceKind } from "@/lib/kinds";
import { ProposalStudio } from "@/components/proposal-studio";
import { reviseSlideAction, saveMarkdown } from "@/app/(admin)/decks/actions";
import { PublishPanel } from "./publish-panel";
import { AnalyticsPanel } from "./analytics-panel";
import { VersionsPanel, SettingsPanel } from "./more-panels";
import { TranslationsPanel } from "./translations-panel";
import { ThemePicker } from "./theme-picker";
import { isThemeSlug } from "@webdeck/deck";
import { offeredThemes } from "@/lib/ai/generate";
import { aiAvailable } from "@/lib/ai/client";
import { getI18n } from "@/lib/i18n/server";
import { translateMsg } from "@/lib/i18n/core";

export const dynamic = "force-dynamic";

export default async function DeckPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const m = await requireMembership();
  const { id } = await params;
  const sp = Object.fromEntries(Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  const { t, lang } = await getI18n();
  const [row] = await db.select({ deck: decks, pub: publications }).from(decks).leftJoin(publications, eq(publications.deckId, decks.id))
    .where(and(eq(decks.id, id), eq(decks.orgId, m.org.id))).limit(1);
  if (!row || spaceKind(row.deck.kind)) notFound();
  const { deck, pub } = row;
  const picks = sp.pick === undefined ? [] : sp.pick.split(",").filter(isThemeSlug).slice(0, 3);
  const pickSlugs = picks.length ? picks : offeredThemes().slice(0, 3);
  const versions = await db.select({ id: deckVersions.id, version: deckVersions.version, note: deckVersions.note, slides: deckVersions.slides, createdAt: deckVersions.createdAt, markdown: deckVersions.markdown, slideTitles: deckVersions.slideTitles }).from(deckVersions).where(eq(deckVersions.deckId, id)).orderBy(desc(deckVersions.version));
  const latest = versions[0];
  const live = !!pub && !pub.revokedAt;
  const publishedIsStale = live && latest && pub.versionId !== latest.id;
  const translations = await db.select().from(deckTranslations).where(eq(deckTranslations.deckId, id)).orderBy(deckTranslations.lang);
  const publishedLangs = pub ? (await db.select({ lang: publicationLangs.lang }).from(publicationLangs).where(eq(publicationLangs.publicationId, pub.id))).map((r) => r.lang) : [];
  const brand = { primary: m.org.brand.primary, secondary: m.org.brand.secondary };

  return (
    <ProposalStudio
      deck={{ id: deck.id, title: deck.title, theme: deck.theme, lang: deck.lang, customerName: deck.customerName, customerCountry: deck.customerCountry, onlineVersion: live ? pub.version : null, latestVersion: latest?.version ?? 0 }}
      markdown={deck.markdown}
      brand={brand}
      canRevise={aiAvailable()}
      canEdit={m.member.role === "admin" || deck.ownerId === m.user.id}
      save={saveMarkdown.bind(null, deck.id)}
      revise={reviseSlideAction.bind(null, deck.id)}
      query={sp}
      slots={{
        publish: <PublishPanel deck={deck} pub={pub} latestVersion={latest?.version ?? 0} justPublished={sp.published === "1"} />,
        analytics: <AnalyticsPanel deck={deck} pub={pub} slideTitles={latest?.slideTitles ?? []} />,
        languages: <TranslationsPanel deck={deck} pub={pub} translations={translations} publishedLangs={publishedLangs} msg={{ done: sp.done, error: sp.error && sp.error !== "forbidden" ? translateMsg(lang, sp.error) : undefined }} />,
        versions: <VersionsPanel deck={deck} pub={pub} versions={versions} restored={sp.restored} />,
        theme: sp.pick !== undefined || sp.tab === "theme" ? <ThemePicker deck={deck} slugs={pickSlugs} brand={brand} /> : null,
        info: <SettingsPanel deck={deck} isAdmin={m.member.role === "admin"} />,
        publishLabel: t(live ? (publishedIsStale ? "发布新版本" : "发布设置") : "发布"),
      }}
      styleWarning={sp.style ? sp.style.split(",") : null}
      generated={sp.generated === "1"}
      forbidden={sp.error === "forbidden"}
    />
  );
}
