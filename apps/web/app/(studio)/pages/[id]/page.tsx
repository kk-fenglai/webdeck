import { notFound } from "next/navigation";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { deckMessages, decks, deckSources, deckVersions, departments, knowledgeFiles, publications, users } from "@/lib/db/schema";
import { requireMembership } from "@/lib/tenant";
import { accessFor, levelFor } from "@/lib/slides/permissions";
import { can } from "@/lib/slides/permissions-core";
import { lockView } from "@/lib/pages/lock";
import { currentPageVersion } from "@/lib/publish";
import { htmlPlaceholders } from "@/lib/slides/placeholders";
import { shareUrl } from "@/lib/urls";
import { PageStudio } from "@/components/page-studio";
import { publishPage, revokePageLink } from "@/app/(admin)/pages/actions";
import { PublishPanel } from "@/app/(studio)/slides/[id]/publish-panel";
import { PageAnalyticsPanel } from "./analytics-panel";
import { PageAnswersPanel } from "./answers-panel";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const m = await requireMembership();
  const { id } = await params;
  const [deck] = await db.select().from(decks).where(and(eq(decks.id, id), eq(decks.orgId, m.org.id), eq(decks.kind, "page"))).limit(1);
  // the title is content too: only people who may open the page see it
  const allowed = deck && (await levelFor(m.user.id, m.org.id, deck));
  return { title: allowed ? deck.title : "WebDeck" };
}

export default async function FreePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const m = await requireMembership();
  const { id } = await params;
  const sp = await searchParams;
  const initialQuery = Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  const [deck] = await db.select().from(decks).where(and(eq(decks.id, id), eq(decks.orgId, m.org.id))).limit(1);
  if (!deck || deck.kind !== "page") notFound();
  const access = await accessFor(m.user.id, m.org.id, deck);
  if (!access.level) notFound();
  const watermark = access.space?.watermark || access.docDefaults.watermark
    ? { name: m.user.name || m.user.email, date: new Date().toLocaleDateString("en-CA") }
    : null;

  const [messages, linked, versions, [pub], [dept], [owner], lock] = await Promise.all([
    db.select().from(deckMessages).where(eq(deckMessages.deckId, deck.id)).orderBy(asc(deckMessages.createdAt)),
    db.select({ id: knowledgeFiles.id, name: knowledgeFiles.name }).from(deckSources).innerJoin(knowledgeFiles, eq(knowledgeFiles.id, deckSources.fileId)).where(eq(deckSources.deckId, deck.id)),
    db.select({ id: deckVersions.id, version: deckVersions.version, note: deckVersions.note, createdAt: deckVersions.createdAt }).from(deckVersions).where(eq(deckVersions.deckId, deck.id)).orderBy(desc(deckVersions.version)).limit(30),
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
  const attachmentNames = { ...files, ...Object.fromEntries(oldFiles.map((f) => [f.id, f.name])) };
  const latest = versions[0]?.version ?? 0;
  // Readers' emails and the link's settings are for the people who work on the page, not for viewers.
  const canEdit = can(access.level, "edit", access);
  const current = canEdit ? await currentPageVersion(deck.id) : null;

  return (
    <PageStudio
      deck={{ id: deck.id, title: deck.title, departmentId: deck.departmentId, department: dept?.name ?? "", owner: owner?.name || owner?.email || "" }}
      messages={messages.map((msg) => ({
        id: msg.id, role: msg.role, content: msg.content, slideIndex: null,
        attachments: msg.attachments.map((fid) => ({ id: fid, name: attachmentNames[fid] ?? "" })),
      }))}
      files={files}
      access={access}
      watermark={watermark}
      versions={versions.map((v) => ({ id: v.id, version: v.version, note: v.note ?? "", at: v.createdAt.toISOString() }))}
      published={!!pub && !pub.revokedAt ? { url: shareUrl(pub.slug), version: pub.version } : null}
      lock={lock}
      initialQuery={initialQuery}
      slots={canEdit ? {
        publish: <PublishPanel deck={deck} pub={pub ?? null} outdated={latest > (pub?.version ?? latest)} placeholders={htmlPlaceholders(current?.html ?? "")} justPublished={initialQuery.published === "1"}
          actions={{ publish: publishPage, revoke: revokePageLink }} canManage={access.level === "manage"} />,
        analytics: <PageAnalyticsPanel pub={pub ?? null} />,
        answers: <PageAnswersPanel deckId={deck.id} pub={pub ?? null} />,
      } : null}
    />
  );
}
