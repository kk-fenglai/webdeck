import type { decks, publications } from "@/lib/db/schema";
import { restoreVersion, updateDeckMeta, deleteDeck } from "../actions";
import { LANGS } from "@/lib/templates";
import { Field, fmtDate } from "@/components/ui";
import { ConfirmButton } from "@/components/client";

type Deck = typeof decks.$inferSelect; type Pub = typeof publications.$inferSelect;
type V = { id: string; version: number; note: string | null; slides: number; createdAt: Date; markdown: string };

export function VersionsPanel({ deck, pub, versions, restored }: { deck: Deck; pub: Pub | null; versions: V[]; restored?: string }) {
  return (
    <section className="card p-0">
      {restored && <p className="m-5 mb-0 rounded-md bg-emerald-50 px-4 py-2 text-[13px] text-emerald-700">已把第 {restored} 版的内容恢复为最新版本。到「发布与分享」发布后客户才会看到。</p>}
      <ul className="divide-y divide-black/[.06]">
        {versions.map((v, i) => (
          <li key={v.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-[14px]">
            <div>
              <span className="font-serif text-[18px]">第 {v.version} 版</span>
              <span className="ml-2 text-black/50">{v.slides} 页 · {fmtDate(v.createdAt)}{v.note ? ` · ${v.note}` : ""}</span>
              {pub?.versionId === v.id && !pub.revokedAt && <span className="ml-2 pill bg-emerald-50 text-emerald-700">线上</span>}
              {i === 0 && <span className="ml-2 pill bg-black/[.06]">最新</span>}
            </div>
            <div className="flex gap-2">
              <a className="btn-ghost h-8" href={`/api/decks/${deck.id}/pdf?version=${v.id}`}>PDF</a>
              {i !== 0 && (
                <form action={restoreVersion}><input type="hidden" name="id" value={deck.id} /><input type="hidden" name="versionId" value={v.id} /><button className="btn-ghost h-8" type="submit">回退到这版</button></form>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function SettingsPanel({ deck, isAdmin }: { deck: Deck; isAdmin: boolean }) {
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
      <form action={updateDeckMeta} className="card space-y-5">
        <input type="hidden" name="id" value={deck.id} />
        <Field label="方案标题"><input name="title" className="input" defaultValue={deck.title} required /></Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="客户公司"><input name="customerName" className="input" defaultValue={deck.customerName ?? ""} /></Field>
          <Field label="客户国家 / 地区"><input name="customerCountry" className="input" defaultValue={deck.customerCountry ?? ""} /></Field>
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="主语言"><select name="lang" defaultValue={deck.lang} className="input">{LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</select></Field>
          <Field label="主题"><select name="theme" defaultValue={deck.theme} className="input"><option value="vault">Vault</option><option value="light">Light</option><option value="dark">Dark</option></select></Field>
        </div>
        <button className="btn-primary" type="submit">保存</button>
      </form>
      <div className="card">
        <div className="label mb-2">危险操作</div>
        <p className="text-[13px] text-black/60">删除方案会同时删除链接和全部阅读数据，不可恢复。{!isAdmin && "（只有管理员或方案的业务员可以删除）"}</p>
        <form action={deleteDeck} className="mt-4"><input type="hidden" name="id" value={deck.id} /><ConfirmButton confirm={`确定删除「${deck.title}」？链接会立即失效。`} type="submit">删除方案</ConfirmButton></form>
      </div>
    </div>
  );
}
