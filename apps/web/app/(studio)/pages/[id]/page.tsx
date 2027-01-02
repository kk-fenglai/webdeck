import { openStudio } from "@/lib/editor-url";
import { and, asc, eq, inArray } from "drizzle-orm";
import { senderOf } from "@/lib/author";
import { db } from "@/lib/db";
import { deckMessages, deckSources, departments, knowledgeFiles, publications, users } from "@/lib/db/schema";
import { moneyOf, receiptsIn, receiptsOfReplies } from "@/lib/charging";
import { currentProject } from "@/lib/tenant";
import { levelFor } from "@/lib/slides/permissions";
import { can } from "@/lib/slides/permissions-core";
import { watermarkFor } from "@/lib/slides/watermark";
import { internalColumnsOf } from "@/lib/slides/internal-choice";
import { blockedIn } from "@/lib/pages/blocked";
import { lockView } from "@/lib/pages/lock";
import { currentPageVersion, loadPublication } from "@/lib/publish";
import { hasUnpublishedChanges } from "@/lib/slides/live";
import { htmlPlaceholders } from "@/lib/slides/placeholders";
import { listVersions } from "@/lib/slides/versions";
import { closedReason } from "@/lib/gate";
import { shareUrl } from "@/lib/urls";
import { PageStudio } from "@/components/page-studio";
import { publishPage, revokePageLink, savePageLink } from "@/app/(admin)/pages/actions";
import { PublishPanel } from "@/app/(studio)/slides/[id]/publish-panel";
import { PageAnalyticsPanel } from "./analytics-panel";
import { PageAnswersPanel } from "./answers-panel";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const m = await currentProject(id);
  // the title is content too: only people who may open the page see it
  const allowed = m?.deck.kind === "page" && (await levelFor(m.user.id, m.org.id, m.deck));
  return { title: allowed ? m.deck.title : "Allpage" };
}

export default async function FreePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const { m, access } = await openStudio(id, "page");
  const { deck } = m;
  const sp = await searchParams;
  const initialQuery = Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  const watermark = await watermarkFor(m.user, access);

  const [messages, linked, versions, [pub], [dept], [owner], lock] = await Promise.all([
    db.select().from(deckMessages).where(eq(deckMessages.deckId, deck.id)).orderBy(asc(deckMessages.createdAt)),
    db.select({ id: knowledgeFiles.id, name: knowledgeFiles.name }).from(deckSources).innerJoin(knowledgeFiles, eq(knowledgeFiles.id, deckSources.fileId)).where(eq(deckSources.deckId, deck.id)),
    listVersions(deck),
    db.select().from(publications).where(eq(publications.deckId, deck.id)).limit(1),
    deck.departmentId ? db.select({ name: departments.name }).from(departments).where(eq(departments.id, deck.departmentId)).limit(1) : Promise.resolve([]),
    db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, deck.ownerId)).limit(1),
    lockView(deck, m.user.id),
  ]);

  // Names for attachments of older messages whose file is no longer linked.
  const files: Record<string, string> = Object.fromEntries(linked.map((f) => [f.id, f.name]));
  const attachmentIds = [...new Set(messages.flatMap((msg) => msg.attachments))].filter((fid) => !files[fid]);
  const oldFiles = attachmentIds.length
    ? await db.select({ id: knowledgeFiles.id, name: knowledgeFiles.name }).from(knowledgeFiles).where(and(eq(knowledgeFiles.orgId, m.org.id), inArray(knowledgeFiles.id, attachmentIds)))
    : [];
  const receipts = receiptsOfReplies(messages, await receiptsIn(deck.id, m.user.id));
  const attachmentNames = { ...files, ...Object.fromEntries(oldFiles.map((f) => [f.id, f.name])) };
  // Readers' emails and the link's settings are for the people who work on the page, not for viewers.
  const canEdit = can(access.level, "edit", access);
  const current = canEdit ? await currentPageVersion(deck.id) : null;
  const live = canEdit && pub && !pub.revokedAt ? await loadPublication(pub.slug) : null;
  const outdated = !!live && hasUnpublishedChanges(
    { kind: "page", title: deck.title, html: current?.html ?? "", company: senderOf(m.org) ?? "Allpage" },
    live,
  );

  return (
    <PageStudio
      deck={{ id: deck.id, space: deck.orgId, title: deck.title, departmentId: deck.departmentId, department: dept?.name ?? "", owner: owner?.name || owner?.email || "" }}
      messages={messages.map((msg) => ({
        id: msg.id, role: msg.role, content: msg.content, slideIndex: null, notices: msg.notices ?? undefined, receipt: receipts.get(msg.id),
        attachments: msg.attachments.map((fid) => ({ id: fid, name: attachmentNames[fid] ?? "" })),
      }))}
      files={files}
      internal={canEdit ? await internalColumnsOf(deck.id) : {}}
      me={m.user.id}
      access={access}
      watermark={watermark}
      versions={versions}
      liveVersion={pub && !closedReason(pub) ? pub.version : null}
      published={live ? { url: shareUrl(live.pub.slug), version: live.pub.version, outdated } : null}
      money={canEdit ? await moneyOf(m.user.id, lock.state === "mine") : null}
      lock={lock}
      slots={canEdit ? {
        publish: <PublishPanel deck={deck} pub={pub ?? null} outdated={outdated} placeholders={htmlPlaceholders(current?.html ?? "")} blocked={blockedIn(current?.html ?? "")} published={initialQuery.published}
          actions={{ publish: publishPage.bind(null, deck.id), save: savePageLink.bind(null, deck.id), revoke: revokePageLink }} canManage={access.level === "manage"} />,
        analytics: <PageAnalyticsPanel pub={pub ?? null} />,
        answers: <PageAnswersPanel deckId={deck.id} pub={pub ?? null} />,
      } : null}
    />
  );
}
