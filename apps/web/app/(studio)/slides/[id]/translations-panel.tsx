import type { decks, deckTranslations, publicationLangs, publications } from "@/lib/db/schema";
import { LANGS } from "@/lib/templates";
import { langLabel } from "@/lib/langs";
import { aiState } from "@/lib/ai/client";
import { billing } from "@/lib/charging";
import { Field } from "@/components/ui";
import { getI18n } from "@/lib/i18n/server";
import { ConfirmButton, SubmitButton } from "@/components/client";
import { removeSlidesTranslation, republishSlidesLanguages, translateAllStaleSlides, translateSlides } from "@/app/(admin)/slides/actions";
import { isTranslationOf } from "@/lib/slides/translations";
import { untranslatedInUrl } from "@/lib/slides/untranslated";
import { saidNow, sentence, SITE_PROBLEM, type Message } from "@/lib/i18n/errors";

type Deck = typeof decks.$inferSelect; type Pub = typeof publications.$inferSelect; type Tr = typeof deckTranslations.$inferSelect;

/** `pages` are the languages the link has beside its version, `liveMarkdown` that version's text, null when no link is live. */
export async function TranslationsPanel({ deck, pub, translations, pages, liveMarkdown, msg }: { deck: Deck; pub: Pub | null; translations: Tr[]; pages: Pick<typeof publicationLangs.$inferSelect, "lang" | "updatedAt">[]; liveMarkdown: string | null; msg?: { done?: string; untranslated?: string; error: Message | null } }) {
  const [{ t, lang, fmtDate }, ai] = await Promise.all([getI18n(), aiState()]);
  const publishedLangs = pages.map((p) => p.lang);
  const stale = translations.filter((tr) => !isTranslationOf(tr, deck.markdown));
  const ofLive = translations.filter((tr) => liveMarkdown !== null && isTranslationOf(tr, liveMarkdown));
  const toPush = ofLive.filter((tr) => !pages.some((p) => p.lang === tr.lang && p.updatedAt >= tr.updatedAt));
  const names = (list: Tr[]) => list.map((tr) => langLabel(tr.lang)).join(lang === "zh" ? "、" : ", ");
  const leftOut = names(translations.filter((tr) => !ofLive.includes(tr)));
  const pushed = leftOut ? t("对得上的语言版本已同步到线上链接。{langs} 的译文和线上的原文对不上，没有同步，线上没有变。", { langs: leftOut }) : t("已把所有语言版本同步到线上链接。");
  const untranslated = untranslatedInUrl(msg?.untranslated, deck.markdown, translations.map((tr) => tr.lang));
  const remaining = LANGS.filter((l) => l.code !== deck.lang && !translations.some((tr) => tr.lang === l.code));
  return (
    <div className="space-y-5 px-5 py-5">
      <section className="space-y-5">
        {msg?.error && (
          <div className="note-warn space-y-1">
            <p>{sentence(lang, saidNow(msg.error, ai))}</p>
            {msg.error.code === "translate.unfinished" && stale.length > 0 && <p>{t("{langs} 还是原来的译文。", { langs: names(stale) })}</p>}
          </div>
        )}
        {msg?.done && <p className="note">{msg.done === "published" ? pushed : msg.done === "all" ? t("已重新翻译所有过期版本。") : t("已生成 {lang} 版本。", { lang: langLabel(msg.done) })}</p>}
        {untranslated.map(({ lang: code, count, first }) => (
          <div key={code} className="note-warn space-y-1">
            <p>{t("{lang} 版本有 {n} 处没有翻译，保留了原文：", { lang: langLabel(code), n: count })}</p>
            <ul className="list-disc pl-4 font-normal [overflow-wrap:anywhere]">{first.map((text, i) => <li key={i}>{text}</li>)}</ul>
            {count > first.length && <p className="font-normal">{t("另外还有 {n} 处。", { n: count - first.length })}</p>}
            <p className="font-normal">{t("可以点「重新翻译」再试一次。")}</p>
          </div>
        ))}
        <div>
          <div className="label">{t("主语言")}</div>
          <div className="mt-1 text-sm">{langLabel(deck.lang)} <span className="text-muted">{t("· 在编辑器里修改的就是这一版")}</span></div>
        </div>
        <div>
          <div className="label mb-2">{t("其他语言")}</div>
          {translations.length === 0 ? <p className="text-sm text-muted">{t("还没有翻译。客户打开时会按浏览器语言自动选择已有版本，顶部可手动切换。")}</p> : (
            <ul className="divide-y divide-line">
              {translations.map((tr) => (
                <li key={tr.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <div>
                    <span className="font-medium">{langLabel(tr.lang)}</span>
                    <span className="ml-2 text-xs text-muted">{fmtDate(tr.updatedAt)} · {tr.provider === "deepseek" ? "DeepSeek" : tr.provider === "claude" ? "Claude" : tr.provider}</span>
                    {stale.includes(tr) && <span className="ml-2 pill !text-text">{t("需要同步翻译")}</span>}
                    {pub && !pub.revokedAt && !publishedLangs.includes(tr.lang) && <span className="ml-2 pill">{t("未上线")}</span>}
                    {publishedLangs.includes(tr.lang) && <span className="ml-2 pill !border-transparent bg-text !text-white">{t("线上")}</span>}
                  </div>
                  <div className="flex gap-2">
                    <a className="btn-ghost h-8 px-3" href={`/api/decks/${deck.id}/preview?lang=${tr.lang}`} target="_blank" rel="noopener">{t("预览")}</a>
                    <form action={translateSlides}><input type="hidden" name="id" value={deck.id} /><input type="hidden" name="lang" value={tr.lang} /><SubmitButton className="btn-ghost h-8 px-3" pendingLabel={t("翻译中…")}>{t("重新翻译")}</SubmitButton></form>
                    <form action={removeSlidesTranslation}><input type="hidden" name="id" value={deck.id} /><input type="hidden" name="lang" value={tr.lang} /><ConfirmButton confirm={t("删除 {lang} 版本？", { lang: langLabel(tr.lang) })} className="btn-ghost h-8 px-3" type="submit">{t("删除")}</ConfirmButton></form>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex flex-wrap gap-2 border-t border-line pt-4">
          {stale.length > 0 && <form action={translateAllStaleSlides}><input type="hidden" name="id" value={deck.id} /><SubmitButton className="btn-primary" pendingLabel={t("翻译中…")}>{t("一键同步 {n} 个过期版本", { n: stale.length })}</SubmitButton></form>}
          {toPush.length > 0 && <form action={republishSlidesLanguages}><input type="hidden" name="id" value={deck.id} /><SubmitButton className="btn-ghost" pendingLabel={t("发布中…")}>{t("把语言版本同步到线上链接")}</SubmitButton></form>}
        </div>
        <form action={translateSlides} className="flex flex-wrap items-end gap-3 border-t border-line pt-5">
          <input type="hidden" name="id" value={deck.id} />
          <div className="min-w-[200px]"><Field label={t("追加语言")}><select name="lang" className="input">{remaining.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</select></Field></div>
          <SubmitButton className="btn-primary" pendingLabel={t("翻译中…")} disabled={ai === "unconfigured" || remaining.length === 0}>{t("翻译")}</SubmitButton>
          {(ai === "unconfigured" || (ai === "down" && !msg?.error)) && <span className="text-xs font-semibold">{sentence(lang, SITE_PROBLEM)}</span>}
          {billing() && <span className="basis-full text-xs text-muted">{t("翻译现在不收费。")}</span>}
        </form>
      </section>
      <aside className="border-t border-line pt-5 text-sm text-muted">
        <div className="label mb-2 text-text">{t("规则")}</div>
        <ul className="list-disc space-y-1 pl-4">
          <li>{t("术语表里的词在所有语言中保持一致；数字、单位、链接、来源标签和「待补充」占位不会被翻译改动。")}</li>
          <li>{t("主语言改动后，所有翻译标记为「需要同步翻译」，一键同步即可。")}</li>
          <li>{t("阅读端按浏览器语言自动选择，顶部药丸可切换；阿拉伯语自动右到左排版。")}</li>
          <li>{t("发布时，和原文对得上的翻译一起上线，旧的要先重新翻译。发布以后再翻译的，用「把语言版本同步到线上链接」推送；如果原文也改过，要重新发布。")}</li>
        </ul>
      </aside>
    </div>
  );
}
