import { notFound } from "next/navigation";
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { db } from "@/lib/db";
import { deckMessages, decks, deckSources, deckTranslations, deckVersions, departments, knowledgeFiles, publicationLangs, publications, users } from "@/lib/db/schema";
import { requireMembership } from "@/lib/tenant";
import { accessFor, levelFor } from "@/lib/slides/permissions";
import { can } from "@/lib/slides/permissions-core";
import { getLang } from "@/lib/i18n/server";
import { translateMsg } from "@/lib/i18n/core";
import { publishSlides, revokeSlidesLink } from "@/app/(admin)/slides/actions";
import { PublishPanel } from "./publish-panel";
import { AnalyticsPanel } from "./analytics-panel";
import { TranslationsPanel } from "./translations-panel";
import { loadDeckData } from "@/lib/slides/store";
import { liveIsOutdated } from "@/lib/slides/live";
import { slidePlaceholders } from "@/lib/slides/placeholders";
import { lockView } from "@/lib/pages/lock";
import { parseTheme } from "@webdeck/deck";
import { shareUrl } from "@/lib/urls";
import { SlidesStudio } from "@/components/slides-studio";
import { themeCss } from "@webdeck/deck/theme-css";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const m = await requireMembership();
  const { id } = await params;
  const [deck] = await db.select().from(decks).where(and(eq(decks.id, id), eq(decks.orgId, m.org.id), eq(decks.kind, "slides"))).limit(1);
  // the title is content too: only people who may open the slides see them
  const allowed = deck && (await levelFor(m.user.id, m.org.id, deck));
  return { title: allowed ? deck.title : "WebDeck" };
}

export default async function SlidesPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const m = await requireMembership();
  const { id } = await params;
  const sp = await searchParams;
  const initialQuery = Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  const [deck] = await db.select().from(decks).where(and(eq(decks.id, id), eq(decks.orgId, m.org.id))).limit(1);
  if (!deck || deck.kind !== "slides") notFound();
  const access = await accessFor(m.user.id, m.org.id, deck);
  if (!access.level) notFound();
  const watermark = access.space?.watermark || access.docDefaults.watermark
    ? { name: m.user.name || m.user.email, date: new Date().toLocaleDateString("en-CA") }
    : null;

  const [data, messages, linked, versions, [pub], [dept], [owner], lock] = await Promise.all([
    loadDeckData(deck.id),
    db.select().from(deckMessages).where(eq(deckMessages.deckId, deck.id)).orderBy(asc(deckMessages.createdAt)),
    db.select({ id: knowledgeFiles.id, name: knowledgeFiles.name }).from(deckSources).innerJoin(knowledgeFiles, eq(knowledgeFiles.id, deckSources.fileId)).where(eq(deckSources.deckId, deck.id)),
    db.select({ version: deckVersions.version, note: deckVersions.note, createdAt: deckVersions.createdAt, slideTitles: deckVersions.slideTitles }).from(deckVersions).where(eq(deckVersions.deckId, deck.id)).orderBy(desc(deckVersions.version)).limit(30),
    db.select().from(publications).where(eq(publications.deckId, deck.id)).limit(1),
    deck.departmentId ? db.select({ name: departments.name }).from(departments).where(eq(departments.id, deck.departmentId)).limit(1) : Promise.resolve([]),
    db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, deck.ownerId)).limit(1),
    lockView(deck, m.user.id),
  ]);

  // Names for attachments of older messages whose file is no longer linked, and for editors of values.
  const files: Record<string, string> = Object.fromEntries(linked.map((f) => [f.id, f.name]));
  const attachmentIds = [...new Set(messages.flatMap((msg) => msg.attachments))].filter((fid) => !files[fid]);
  const editorIds = [...new Set(Object.values(data.values).flatMap((v) => (v.edited ? [v.edited.by] : [])))];
  const [oldFiles, editors] = await Promise.all([
    attachmentIds.length ? db.select({ id: knowledgeFiles.id, name: knowledgeFiles.name }).from(knowledgeFiles).where(and(eq(knowledgeFiles.orgId, m.org.id), inArray(knowledgeFiles.id, attachmentIds))) : [],
    editorIds.length ? db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, editorIds)) : [],
  ]);
  const attachmentNames = { ...files, ...Object.fromEntries(oldFiles.map((f) => [f.id, f.name])) };
  const people = { ...Object.fromEntries(editors.map((u) => [u.id, u.name || u.email || ""])), [m.user.id]: m.user.name || m.user.email };

  // Link settings, readers and translations are for the people who work on the slides, not for viewers.
  const canEdit = can(access.level, "edit", access);
  const [translations, publishedLangs] = canEdit ? await Promise.all([
    db.select().from(deckTranslations).where(and(eq(deckTranslations.deckId, deck.id), ne(deckTranslations.lang, deck.lang))).orderBy(deckTranslations.lang),
    pub ? db.select({ lang: publicationLangs.lang }).from(publicationLangs).where(eq(publicationLangs.publicationId, pub.id)).then((rs) => rs.map((r) => r.lang)) : [],
  ]) : [[], []];
  const live = pub && !pub.revokedAt ? pub : null;
  const [liveVersion] = canEdit && live
    ? await db.select({ markdown: deckVersions.markdown, html: deckVersions.html, data: deckVersions.data }).from(deckVersions).where(eq(deckVersions.id, live.versionId)).limit(1)
    : [];
  const outdated = !!liveVersion && liveIsOutdated({ title: deck.title, theme: parseTheme(deck.theme), markdown: deck.markdown, data }, liveVersion);
  const latest = versions[0];
  const error = initialQuery.error && initialQuery.error !== "forbidden" ? translateMsg(await getLang(), initialQuery.error) : undefined;

  return (
    <SlidesStudio
      deck={{
        id: deck.id, title: deck.title, theme: deck.theme, lang: deck.lang, period: deck.period ?? "", departmentId: deck.departmentId, department: dept?.name ?? "",
        owner: owner?.name || owner?.email || "", submitted: !!deck.submittedAt, customerName: deck.customerName ?? "", customerCountry: deck.customerCountry ?? "",
      }}
      themeCss={themeCss(deck.theme)}
      markdown={deck.markdown}
      data={data}
      messages={messages.map((msg) => ({
        id: msg.id, role: msg.role, content: msg.content, slideIndex: msg.slideIndex, notices: msg.notices ?? undefined,
        attachments: msg.attachments.map((fid) => ({ id: fid, name: attachmentNames[fid] ?? "" })),
      }))}
      files={files}
      people={people}
      me={m.user.id}
      access={access}
      watermark={watermark}
      brand={{ primary: m.org.brand.primary, secondary: m.org.brand.secondary }}
      versions={versions.map((v) => ({ version: v.version, note: v.note ?? "", at: v.createdAt.toISOString() }))}
      publication={live ? { url: shareUrl(live.slug), version: live.version, outdated } : null}
      lock={lock}
      initialQuery={initialQuery}
      slots={canEdit ? {
        publish: <PublishPanel deck={deck} pub={pub ?? null} outdated={outdated} placeholders={slidePlaceholders(deck.markdown, data)} justPublished={initialQuery.published === "1"}
          actions={{ publish: publishSlides, revoke: revokeSlidesLink }} canManage={access.level === "manage"} />,
        analytics: <AnalyticsPanel deck={deck} pub={pub ?? null} slideTitles={latest?.slideTitles ?? []} />,
        languages: <TranslationsPanel deck={deck} pub={pub ?? null} translations={translations} publishedLangs={publishedLangs}
          msg={{ done: initialQuery.done, error: initialQuery.tab === "languages" ? error : undefined }} />,
      } : null}
      error={initialQuery.tab === "publish" ? error : undefined}
    />
  );
}
