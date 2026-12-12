import type { decks, publications } from "@/lib/db/schema";
import { restoreVersion, updateDeckMeta, deleteDeck } from "@/app/(admin)/decks/actions";
import { LANGS } from "@/lib/templates";
import { themeIndex } from "@webdeck/deck";
import { Field } from "@/components/ui";
import { getI18n } from "@/lib/i18n/server";
import { ConfirmButton } from "@/components/client";

type Deck = typeof decks.$inferSelect; type Pub = typeof publications.$inferSelect;
type V = { id: string; version: number; note: string | null; slides: number; createdAt: Date; markdown: string };

export async function VersionsPanel({ deck, pub, versions, restored }: { deck: Deck; pub: Pub | null; versions: V[]; restored?: string }) {
  const { t, fmtDate } = await getI18n();
  return (
    <section className="py-2">
      {restored && <p className="mx-5 my-3 note">{t("已把第 {n} 版的内容恢复为最新版本。到「发布与分享」发布后客户才会看到。", { n: restored })}</p>}
      <ul className="divide-y divide-line">
        {versions.map((v, i) => (
          <li key={v.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
            <div>
              <span className="font-semibold tabular-nums">{t("第 {n} 版", { n: v.version })}</span>
              <span className="ml-2 text-muted">{t("{n} 页", { n: v.slides })} · {fmtDate(v.createdAt)}{v.note ? ` · ${translateNote(t, v.note)}` : ""}</span>
              {pub?.versionId === v.id && !pub.revokedAt && <span className="ml-2 pill !border-transparent bg-text !text-white">{t("线上")}</span>}
              {i === 0 && <span className="ml-2 pill">{t("最新")}</span>}
            </div>
            <div className="flex gap-2">
              <a className="btn-ghost h-8 px-3" href={`/api/decks/${deck.id}/pdf?version=${v.id}`}>PDF</a>
              {i !== 0 && (
                <form action={restoreVersion}><input type="hidden" name="id" value={deck.id} /><input type="hidden" name="versionId" value={v.id} /><button className="btn-ghost h-8 px-3" type="submit">{t("回退到这版")}</button></form>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export async function SettingsPanel({ deck, isAdmin }: { deck: Deck; isAdmin: boolean }) {
  const { t } = await getI18n();
  return (
    <div className="space-y-6 px-5 py-5">
      <form action={updateDeckMeta} className="space-y-5">
        <input type="hidden" name="id" value={deck.id} />
        <Field label={t("方案标题")}><input name="title" className="input" defaultValue={deck.title} required /></Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={t("客户公司")}><input name="customerName" className="input" defaultValue={deck.customerName ?? ""} /></Field>
          <Field label={t("客户国家 / 地区")}><input name="customerCountry" className="input" defaultValue={deck.customerCountry ?? ""} /></Field>
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={t("主语言")}><select name="lang" defaultValue={deck.lang} className="input">{LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</select></Field>
          <Field label={t("主题")}><select name="theme" defaultValue={deck.theme} className="input">{themeIndex.map((th) => <option key={th.slug} value={th.slug}>{th.name}</option>)}</select></Field>
        </div>
        <button className="btn-primary" type="submit">{t("保存")}</button>
      </form>
      <div className="border-t border-line pt-5">
        <div className="label mb-2">{t("危险操作")}</div>
        <p className="text-sm text-muted">{t("删除方案会同时删除链接和全部阅读数据，不可恢复。")}{!isAdmin && t("（只有管理员或方案的业务员可以删除）")}</p>
        <form action={deleteDeck} className="mt-4"><input type="hidden" name="id" value={deck.id} /><ConfirmButton confirm={t("确定删除「{title}」？链接会立即失效。", { title: deck.title })} type="submit">{t("删除方案")}</ConfirmButton></form>
      </div>
    </div>
  );
}

/** Version notes are stored in Chinese by the deck actions. */
function translateNote(t: (s: string, v?: Record<string, string | number>) => string, note: string) {
  const m = note.match(/^回退到第 (\d+) 版$/);
  return m ? t("回退到第 {n} 版", { n: m[1] }) : t(note);
}
