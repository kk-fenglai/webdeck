import { openStudio } from "@/lib/editor-url";
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { senderOf } from "@/lib/author";
import { db } from "@/lib/db";
import { deckMessages, deckSources, deckTranslations, deckVersions, departments, knowledgeFiles, publicationLangs, publications, users } from "@/lib/db/schema";
import { moneyOf, receiptsIn, receiptsOfReplies } from "@/lib/charging";
import { currentProject } from "@/lib/tenant";
import { levelFor } from "@/lib/slides/permissions";
import { can } from "@/lib/slides/permissions-core";
import { watermarkFor } from "@/lib/slides/watermark";
import { internalColumnsOf } from "@/lib/slides/internal-choice";
import { publishSlides, revokeSlidesLink, saveSlidesLink } from "@/app/(admin)/slides/actions";
import { PublishPanel } from "./publish-panel";
import { AnalyticsPanel } from "./analytics-panel";
import { TranslationsPanel } from "./translations-panel";
import { loadDeckData } from "@/lib/slides/store";
import { signDeckImages } from "@/lib/slides/images";
import { hasUnpublishedChanges } from "@/lib/slides/live";
import { listVersions } from "@/lib/slides/versions";
import { closedReason } from "@/lib/gate";
import { outdatedLangs } from "@/lib/slides/translations";
import { markOf, publishMark } from "@/lib/slides/draft";
import { slidePlaceholders } from "@/lib/slides/placeholders";
import { lockView } from "@/lib/pages/lock";
import { shareUrl } from "@/lib/urls";
import { SlidesStudio } from "@/components/slides-studio";
import { themeCss } from "@webdeck/deck/theme-css";
import { errorInUrl } from "@/lib/i18n/errors";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // its actions translate

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const m = await currentProject(id);
  // the title is content too: only people who may open the slides see them
  const allowed = m?.deck.kind === "slides" && (await levelFor(m.user.id, m.org.id, m.deck));
  return { title: allowed ? m.deck.title : "Allpage" };
}

export default async function SlidesPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const { m, access } = await openStudio(id, "slides");
  const { deck } = m;
  const sp = await searchParams;
  const initialQuery = Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  const watermark = await watermarkFor(m.user, access);

  const [data, messages, linked, versions, [pub], [dept], [owner], lock, images] = await Promise.all([
    loadDeckData(deck.id),
    db.select().from(deckMessages).where(eq(deckMessages.deckId, deck.id)).orderBy(asc(deckMessages.createdAt)),
    db.select({ id: knowledgeFiles.id, name: knowledgeFiles.name }).from(deckSources).innerJoin(knowledgeFiles, eq(knowledgeFiles.id, deckSources.fileId)).where(eq(deckSources.deckId, deck.id)),
    listVersions(deck),
    db.select().from(publications).where(eq(publications.deckId, deck.id)).limit(1),
    deck.departmentId ? db.select({ name: departments.name }).from(departments).where(eq(departments.id, deck.departmentId)).limit(1) : Promise.resolve([]),
    db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, deck.ownerId)).limit(1),
    lockView(deck, m.user.id),
    signDeckImages(deck.id),
  ]);

  // Names for attachments of older messages whose file is no longer linked, and for editors of values.
  const files: Record<string, string> = Object.fromEntries(linked.map((f) => [f.id, f.name]));
  const attachmentIds = [...new Set(messages.flatMap((msg) => msg.attachments))].filter((fid) => !files[fid]);
  const editorIds = [...new Set(Object.values(data.values).flatMap((v) => (v.edited ? [v.edited.by] : [])))];
  const [oldFiles, editors] = await Promise.all([
    attachmentIds.length ? db.select({ id: knowledgeFiles.id, name: knowledgeFiles.name }).from(knowledgeFiles).where(and(eq(knowledgeFiles.orgId, m.org.id), inArray(knowledgeFiles.id, attachmentIds))) : [],
    editorIds.length ? db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, editorIds)) : [],
  ]);
  const receipts = receiptsOfReplies(messages, await receiptsIn(deck.id, m.user.id));
  const attachmentNames = { ...files, ...Object.fromEntries(oldFiles.map((f) => [f.id, f.name])) };
  const people = { ...Object.fromEntries(editors.map((u) => [u.id, u.name || u.email || ""])), [m.user.id]: m.user.name || m.user.email };

  // Link settings, readers and translations are for the people who work on the slides, not for viewers.
  const canEdit = can(access.level, "edit", access);
  const [translations, langPages, [titled]] = canEdit ? await Promise.all([
    db.select().from(deckTranslations).where(and(eq(deckTranslations.deckId, deck.id), ne(deckTranslations.lang, deck.lang))).orderBy(deckTranslations.lang),
    pub ? db.select({ lang: publicationLangs.lang, updatedAt: publicationLangs.updatedAt }).from(publicationLangs).where(eq(publicationLangs.publicationId, pub.id)) : [],
    deck.currentVersionId ? db.select({ slideTitles: deckVersions.slideTitles }).from(deckVersions).where(eq(deckVersions.id, deck.currentVersionId)) : [],
  ]) : [[], [], []];
  const live = pub && !pub.revokedAt ? pub : null;
  const [liveVersion] = canEdit && live
    ? await db.select({ markdown: deckVersions.markdown, html: deckVersions.html, data: deckVersions.data }).from(deckVersions).where(eq(deckVersions.id, live.versionId)).limit(1)
    : [];
  const outdated = !!liveVersion && hasUnpublishedChanges(
    { kind: "slides", title: deck.title, theme: deck.theme, customerName: deck.customerName, company: senderOf(m.org) ?? "Allpage", brand: m.org.brand, markdown: deck.markdown, data },
    liveVersion,
  );
  // a version kept beside the draft can be newer than the one the draft came from
  const current = versions.find((v) => v.id === deck.currentVersionId) ?? versions[0];

  return (
    <SlidesStudio
      deck={{
        id: deck.id, space: deck.orgId, title: deck.title, theme: deck.theme, lang: deck.lang, period: deck.period ?? "", departmentId: deck.departmentId, department: dept?.name ?? "",
        owner: owner?.name || owner?.email || "", submitted: !!deck.submittedAt, customerName: deck.customerName ?? "", customerCountry: deck.customerCountry ?? "",
      }}
      themeCss={themeCss(deck.theme)}
      markdown={deck.markdown}
      mark={markOf(deck.markdown)}
      changedAt={deck.updatedAt.toISOString()}
      data={data}
      messages={messages.map((msg) => ({
        id: msg.id, role: msg.role, content: msg.content, slideIndex: msg.slideIndex, notices: msg.notices ?? undefined, receipt: receipts.get(msg.id),
        attachments: msg.attachments.map((fid) => ({ id: fid, name: attachmentNames[fid] ?? "" })),
      }))}
      files={files}
      images={images}
      internal={canEdit ? await internalColumnsOf(deck.id) : {}}
      people={people}
      me={m.user.id}
      access={access}
      watermark={watermark}
      brand={{ primary: m.org.brand.primary, secondary: m.org.brand.secondary }}
      versions={versions}
      liveVersion={pub && !closedReason(pub) ? pub.version : null}
      currentVersion={current?.version ?? null}
      publication={canEdit && live ? { url: shareUrl(live.slug), version: live.version, outdated } : null}
      money={canEdit ? await moneyOf(m.user.id, lock.state === "mine") : null}
      lock={lock}
      slots={canEdit ? {
        publish: <PublishPanel deck={deck} pub={pub ?? null} outdated={outdated} placeholders={slidePlaceholders(deck.markdown, data)} languages={outdatedLangs(translations, deck.markdown, live ? langPages.map((p) => p.lang) : [])} published={initialQuery.published}
          actions={{ publish: publishSlides.bind(null, deck.id, publishMark(deck.markdown, data)), save: saveSlidesLink.bind(null, deck.id), revoke: revokeSlidesLink }} canManage={access.level === "manage"} />,
        analytics: <AnalyticsPanel deck={deck} pub={pub ?? null} slideTitles={titled?.slideTitles ?? []} />,
        languages: <TranslationsPanel deck={deck} pub={pub ?? null} translations={translations} pages={langPages} liveMarkdown={liveVersion?.markdown ?? null}
          msg={{ done: initialQuery.done, untranslated: initialQuery.untranslated, error: initialQuery.tab === "languages" ? errorInUrl(initialQuery.error) : null }} />,
      } : null}
    />
  );
}
