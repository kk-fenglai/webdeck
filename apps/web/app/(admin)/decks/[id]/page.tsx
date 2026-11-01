import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { decks, deckTranslations, deckVersions, publicationLangs, publications, users } from "@/lib/db/schema";
import { requireMembership } from "@/lib/tenant";
import { PageHeader, StatusPill, Tabs } from "@/components/ui";
import { DeckEditor } from "@/components/client";
import { reviseSlideAction, saveMarkdown } from "../actions";
import { PublishPanel } from "./publish-panel";
import { AnalyticsPanel } from "./analytics-panel";
import { VersionsPanel, SettingsPanel } from "./more-panels";
import { TranslationsPanel } from "./translations-panel";
import { aiAvailable } from "@/lib/ai/client";

export const dynamic = "force-dynamic";

export default async function DeckPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const m = await requireMembership();
  const { id } = await params;
  const sp = await searchParams;
  const [row] = await db.select({ deck: decks, pub: publications, owner: users.name }).from(decks).leftJoin(publications, eq(publications.deckId, decks.id)).innerJoin(users, eq(users.id, decks.ownerId))
    .where(and(eq(decks.id, id), eq(decks.orgId, m.org.id))).limit(1);
  if (!row) notFound();
  const { deck, pub } = row;
  const tab = sp.tab ?? "edit";
  const versions = await db.select({ id: deckVersions.id, version: deckVersions.version, note: deckVersions.note, slides: deckVersions.slides, createdAt: deckVersions.createdAt, markdown: deckVersions.markdown }).from(deckVersions).where(eq(deckVersions.deckId, id)).orderBy(desc(deckVersions.version));
  const latest = versions[0];
  const publishedIsStale = !!pub && !pub.revokedAt && latest && pub.versionId !== latest.id;
  const translations = await db.select().from(deckTranslations).where(eq(deckTranslations.deckId, id)).orderBy(deckTranslations.lang);
  const publishedLangs = pub ? (await db.select({ lang: publicationLangs.lang }).from(publicationLangs).where(eq(publicationLangs.publicationId, pub.id))).map((r) => r.lang) : [];

  return (
    <>
      <PageHeader
        eyebrow={<Link href="/decks" className="hover:text-black">← 方案</Link>}
        title={deck.title}
        actions={<>
          <StatusPill status={deck.status} />
          {pub && !pub.revokedAt && <a className="btn-ghost" href={`/p/${pub.slug}`} target="_blank" rel="noopener">打开链接</a>}
          <a className="btn-ghost" href={`/api/decks/${deck.id}/pdf`}>导出 PDF</a>
          <Link className="btn-primary" href={`/decks/${deck.id}?tab=publish`}>{pub && !pub.revokedAt ? (publishedIsStale ? "发布新版本" : "发布设置") : "发布"}</Link>
        </>}
      >
        {deck.customerName || "未填写客户"}{deck.customerCountry ? ` · ${deck.customerCountry}` : ""} · {deck.lang} · 业务员 {row.owner}
        {publishedIsStale && <span className="ml-2 rounded-full bg-amber-50 px-2 py-0.5 font-mono text-[11px] uppercase text-amber-700">线上是第 {pub!.version} 版，当前已到第 {latest.version} 版</span>}
      </PageHeader>
      {sp.error === "forbidden" && <p className="mb-4 rounded-md bg-red-50 px-4 py-2 text-[13px] text-red-700">只有方案的业务员或管理员可以修改这份方案。</p>}
      {sp.generated === "1" && <p className="mb-4 rounded-md bg-emerald-50 px-4 py-2 text-[13px] text-emerald-700">已根据知识库生成初稿。黄色「待补充」是知识库里没有的事实，发出前请逐页检查；也可以选中一页对 agent 说一句话让它改。</p>}

      <Tabs base={`/decks/${deck.id}`} current={tab} tabs={[{ key: "edit", label: "编辑" }, { key: "publish", label: "发布与分享" }, { key: "analytics", label: "客户看了什么" }, { key: "languages", label: `多语言 (${1 + translations.length})` }, { key: "versions", label: `版本 (${versions.length})` }, { key: "settings", label: "信息" }]} />

      {tab === "edit" && (
        <DeckEditor initial={deck.markdown} title={deck.title} lang={deck.lang} theme={deck.theme} brand={{ primary: m.org.brand.primary, secondary: m.org.brand.secondary }} save={saveMarkdown.bind(null, deck.id)} revise={aiAvailable() ? reviseSlideAction.bind(null, deck.id) : undefined} />
      )}
      {tab === "publish" && <PublishPanel deck={deck} pub={pub} latestVersion={latest?.version ?? 0} justPublished={sp.published === "1"} />}
      {tab === "analytics" && <AnalyticsPanel deck={deck} pub={pub} slideTitles={latest ? await slideTitles(latest.id) : []} />}
      {tab === "languages" && <TranslationsPanel deck={deck} pub={pub} translations={translations} publishedLangs={publishedLangs} msg={{ done: sp.done, error: sp.error && sp.error !== "forbidden" ? sp.error : undefined }} />}
      {tab === "versions" && <VersionsPanel deck={deck} pub={pub} versions={versions} restored={sp.restored} />}
      {tab === "settings" && <SettingsPanel deck={deck} isAdmin={m.member.role === "admin"} />}
    </>
  );
}

async function slideTitles(versionId: string) {
  const [v] = await db.select({ t: deckVersions.slideTitles }).from(deckVersions).where(eq(deckVersions.id, versionId)).limit(1);
  return v?.t ?? [];
}
