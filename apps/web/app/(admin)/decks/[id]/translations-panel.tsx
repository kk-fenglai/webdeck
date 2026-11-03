import type { decks, deckTranslations, publications } from "@/lib/db/schema";
import { LANGS } from "@/lib/templates";
import { langLabel } from "@/lib/langs";
import { aiAvailable } from "@/lib/ai/client";
import { Field, fmtDate } from "@/components/ui";
import { ConfirmButton } from "@/components/client";
import { removeTranslation, republishLanguages, translateAllStale, translateDeckAction } from "../actions";

type Deck = typeof decks.$inferSelect; type Pub = typeof publications.$inferSelect; type Tr = typeof deckTranslations.$inferSelect;

export function TranslationsPanel({ deck, pub, translations, publishedLangs, msg }: { deck: Deck; pub: Pub | null; translations: Tr[]; publishedLangs: string[]; msg?: { done?: string; error?: string } }) {
  const stale = translations.filter((t) => t.stale);
  const notLive = pub && !pub.revokedAt ? translations.filter((t) => !publishedLangs.includes(t.lang)) : [];
  const remaining = LANGS.filter((l) => l.code !== deck.lang && !translations.some((t) => t.lang === l.code));
  return (
    <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
      <section className="card space-y-5">
        {msg?.error && <p className="rounded-md bg-red-50 px-4 py-2 text-[13px] text-red-700">{msg.error}</p>}
        {msg?.done && <p className="rounded-md bg-emerald-50 px-4 py-2 text-[13px] text-emerald-700">{msg.done === "published" ? "已把所有语言版本同步到线上链接。" : msg.done === "all" ? "已重新翻译所有过期版本。" : `已生成 ${langLabel(msg.done)} 版本。`}</p>}
        <div>
          <div className="label">主语言</div>
          <div className="mt-1 text-[14px]">{langLabel(deck.lang)} <span className="text-black/40">· 在编辑器里修改的就是这一版</span></div>
        </div>
        <div>
          <div className="label mb-2">其他语言</div>
          {translations.length === 0 ? <p className="text-[13px] text-black/50">还没有翻译。客户打开时会按浏览器语言自动选择已有版本，顶部可手动切换。</p> : (
            <ul className="divide-y divide-black/[.06]">
              {translations.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-[14px]">
                  <div>
                    <span className="font-medium">{langLabel(t.lang)}</span>
                    <span className="ml-2 text-[12px] text-black/50">{fmtDate(t.updatedAt)} · {t.provider === "deepseek" ? "DeepSeek" : t.provider === "mock" ? "mock" : "Claude"}</span>
                    {t.stale && <span className="ml-2 pill bg-amber-50 text-amber-700">需要同步翻译</span>}
                    {pub && !pub.revokedAt && !publishedLangs.includes(t.lang) && <span className="ml-2 pill bg-black/[.06]">未上线</span>}
                    {publishedLangs.includes(t.lang) && <span className="ml-2 pill bg-emerald-50 text-emerald-700">线上</span>}
                  </div>
                  <div className="flex gap-2">
                    <a className="btn-ghost h-8" href={`/api/decks/${deck.id}/preview?lang=${t.lang}`} target="_blank" rel="noopener">预览</a>
                    <form action={translateDeckAction}><input type="hidden" name="id" value={deck.id} /><input type="hidden" name="lang" value={t.lang} /><button className="btn-ghost h-8" type="submit">重新翻译</button></form>
                    <form action={removeTranslation}><input type="hidden" name="id" value={deck.id} /><input type="hidden" name="lang" value={t.lang} /><ConfirmButton confirm={`删除 ${langLabel(t.lang)} 版本？`} className="btn-ghost h-8" type="submit">删除</ConfirmButton></form>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex flex-wrap gap-2 border-t border-black/[.08] pt-4">
          {stale.length > 0 && <form action={translateAllStale}><input type="hidden" name="id" value={deck.id} /><button className="btn-primary" type="submit">一键同步 {stale.length} 个过期版本</button></form>}
          {notLive.length > 0 && <form action={republishLanguages}><input type="hidden" name="id" value={deck.id} /><button className="btn-ghost" type="submit">把语言版本同步到线上链接</button></form>}
        </div>
        <form action={translateDeckAction} className="flex flex-wrap items-end gap-3 border-t border-black/[.08] pt-5">
          <input type="hidden" name="id" value={deck.id} />
          <div className="min-w-[200px]"><Field label="追加语言"><select name="lang" className="input">{remaining.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</select></Field></div>
          <button className="btn-primary" type="submit" disabled={!aiAvailable() || remaining.length === 0}>翻译</button>
          {!aiAvailable() && <span className="text-[12px] text-amber-700">未配置 ANTHROPIC_API_KEY</span>}
        </form>
      </section>
      <aside className="space-y-4 text-[13px] text-black/60">
        <div className="card">
          <div className="label mb-2">规则</div>
          <ul className="list-disc space-y-1 pl-4">
            <li>术语表里的词在所有语言中保持一致；数字、单位、链接、来源标签和「待补充」占位不会被翻译改动。</li>
            <li>主语言改动后，所有翻译标记为「需要同步翻译」，一键同步即可。</li>
            <li>阅读端按浏览器语言自动选择，顶部药丸可切换；阿拉伯语自动右到左排版。</li>
            <li>发布时会把所有翻译一起上线；之后新增的翻译用「同步到线上链接」推送。</li>
          </ul>
        </div>
        <div className="card">
          <div className="label mb-2">成本</div>
          <p>配置了 DEEPSEEK_API_KEY 时批量翻译走 DeepSeek，成本约为 Claude 的十分之一；否则用 Claude 低档位。一份 8 页方案一种语言约几千 token。</p>
        </div>
      </aside>
    </div>
  );
}
