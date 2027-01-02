import QRCode from "qrcode";
import type { decks, publications } from "@/lib/db/schema";
import { shareUrl } from "@/lib/urls";
import { Field } from "@/components/ui";
import { getI18n, getTimeZone } from "@/lib/i18n/server";
import { dayIn } from "@/lib/i18n/core";
import { closedReason } from "@/lib/gate";
import { BlockedNote } from "@/components/blocked-note";
import type { Blocked } from "@/lib/pages/blocked";
import { MoreSettings, Said, WhoWillOpen } from "@/components/publish-parts";
import { whoOpens, type Opens } from "@/lib/who-opens";
import { CopyButton, ConfirmButton, PasswordSwitch } from "@/components/client";
import { PublicLink } from "@/components/public-link";
import { FormCheck, FormInput, SaveButton, SaveForm } from "@/components/save-form";
import type { Edits, FormSaved } from "@/lib/form-edits";
import { endOfDay, linkFields } from "@/lib/form-fields";
import { langLabel } from "@/lib/langs";
import { publishState } from "@/lib/slides/live";
import type { OutdatedLangs } from "@/lib/slides/translations";

type Deck = typeof decks.$inferSelect; type Pub = typeof publications.$inferSelect;

type FormAction = (formData: FormData) => Promise<void>;

/**
 * Short link, QR code and access control of slides or a free page: what most people come for, and the rest folded away. While
 * readers have an older version it begins with the button that updates them, a form of its own, so that settings somebody
 * is in the middle of are neither saved nor lost by it. A page has no WhatsApp or email text: those are written for slides
 * sent to a customer. Without `canManage` (an editor) the panel only publishes: the access settings
 * and revoking are 可管理's, and the server keeps them out of an editor's publish too.
 */
export async function PublishPanel({ deck, pub, outdated, placeholders, blocked = [], languages, published, actions, canManage }: {
  deck: Deck; pub: Pub | null;
  /** The content changed since the link was published. */
  outdated: boolean;
  /** What is still marked to be filled in; `pages` is empty where there are no page numbers. */
  placeholders: { total: number; pages: number[] };
  /** What a free page uses that its readers will not get. */
  blocked?: Blocked[];
  /** The languages of slides whose translation is not of the text to be published. */
  languages?: OutdatedLangs;
  /** ?published= of the form's redirect: "1" for a new version or a link that was not live, "updated" when the version stayed and its title or languages changed, "same" when readers had all of it already, "expired" when a new version was published to an already-expired link. */
  published: string | undefined;
  /** `publish` knows which project it is for and, for slides, which slides and numbers this panel is about; `save` takes the settings of a live link and publishes nothing. Both are told the zone the panel's days are in. */
  actions: { publish: (timeZone: string, edits: Edits) => Promise<FormSaved>; save: (timeZone: string, edits: Edits) => Promise<FormSaved>; revoke: FormAction }; canManage: boolean;
}) {
  const { t, lang, fmtDate } = await getI18n();
  const timeZone = await getTimeZone();
  const fields = linkFields(pub, timeZone);
  // set in another time zone, or before days ended by the clock of whoever set them
  const endsWithinDay = !!pub?.expiresAt && pub.expiresAt.getTime() !== endOfDay(fields.expiresAt, timeZone)?.getTime();
  const slides = deck.kind !== "page";
  const live = pub && !pub.revokedAt ? pub : null;
  const state = publishState({ published: Boolean(live), revoked: Boolean(pub?.revokedAt), outdated });
  const expired = !!live && closedReason(live) === "expired";
  const today = dayIn(timeZone, new Date());
  const url = pub ? shareUrl(pub.slug) : null;
  const qr = url ? await QRCode.toString(shareUrl(pub!.slug, "qr"), { type: "svg", margin: 1, width: 132, color: { dark: "#0d0d0d", light: "#ffffff" } }) : null;
  const qrSrc = qr && `data:image/svg+xml;utf8,${encodeURIComponent(qr)}`;
  const waText = `${deck.title}\n${url ? shareUrl(pub!.slug, "wa") : ""}`;
  const named = (langs: string[]) => ({ langs: langs.map(langLabel).join(lang === "zh" ? "、" : ", ") });
  const mailBody = `Hi${deck.customerName ? " " + deck.customerName : ""},\n\nPlease find our slides here: ${url ? shareUrl(pub!.slug, "em") : ""}\n\nIt opens on any phone, no download needed.\n`;

  const pressed = published && (expired
    ? (published === "same" ? t("已保存，链接已过期。") : t("已更新，链接已过期。"))
    : published === "1" ? t("已发布。客户手里已打开的页面会在 60 秒内提示刷新。")
    : published === "updated" ? t("已更新。")
    : published === "same" ? t("已保存。") : null);
  const showedBanner = state === "published" && !!pressed;
  /** What to know before publishing, beside the button that does. */
  const warnings = (
    <>
      {placeholders.total > 0 && (
        <p role="status" className="note-warn">
          {placeholders.pages.length
            ? t("还有 {n} 处待补充，在第 {pages} 页。现在发布，对方会看到这些标记。", { n: placeholders.total, pages: placeholders.pages.join(lang === "zh" ? "、" : ", ") })
            : t("还有 {n} 处待补充。现在发布，对方会看到这些标记。", { n: placeholders.total })}
        </p>
      )}
      <BlockedNote blocked={blocked} />
      {!!languages?.kept.length && <p role="status" className="note-warn">{t("{langs} 的译文还是旧的，客户会继续看到上次发布的那一页，文字和数字都不会变，里面可能有你后来删掉的内容。可以先到「多语言」重新翻译。", named(languages.kept))}</p>}
      {!!languages?.off.length && <p role="status" className="note-warn">{t("{langs} 的译文是旧的，这次不会上线。请先到「多语言」重新翻译。", named(languages.off))}</p>}
    </>
  );

  return (
    <div className="group space-y-5 px-5 py-5">
      {state === "outdated" && (
        <SaveForm key="update" save={actions.publish.bind(null, timeZone)} fields={{}} labels={{}} className="space-y-3">
          {!expired ? (
            <div className="flex items-center justify-between gap-3 rounded-2xl bg-surface py-3 pl-4 pr-3">
              <p className="text-sm font-semibold">{t("客户看到的还是旧的。")}</p>
              <SaveButton className="btn-primary h-9 shrink-0 px-4" pendingLabel={t("发布中…")}>{t("发布更新")}</SaveButton>
            </div>
          ) : (
            <SaveButton className="btn-primary h-9 shrink-0 px-4" pendingLabel={t("发布中…")}>{t("发布更新")}</SaveButton>
          )}
          {warnings}
        </SaveForm>
      )}
      {showedBanner && live && <Said key={`${published} ${live.version}`} className={expired ? "note-warn" : "note"}>{pressed}</Said>}
      {live ? (
        <section key="link" id="deck-share" className="flex scroll-mt-4 flex-col gap-5 sm:flex-row">
          <div className="min-w-0 flex-1">
            <PublicLink url={url!} />
            {(!expired || !showedBanner) && <p className="mt-3 text-sm text-muted">{whoOpens(fields as Opens, expired, t, lang)}</p>}
          </div>
          <div className="flex shrink-0 items-center gap-3 sm:flex-col sm:gap-2">
            <div className="rounded-2xl border border-line p-1.5">
              {/* eslint-disable-next-line @next/next/no-img-element -- drawn here, nothing to optimise */}
              <img src={qrSrc!} width={132} height={132} alt={t("二维码")} className="block" />
            </div>
            <a className="link text-xs text-muted" href={qrSrc!} download={`${deck.title}-qr.svg`}>{t("下载 SVG")}</a>
          </div>
        </section>
      ) : (
        <Said key={state === "revoked" ? "revoked" : "new"}>
          <div className="text-[17px] font-semibold">{t(state === "revoked" ? "链接已撤回" : "还没有发布")}</div>
          <p className="mt-1 text-sm text-muted">{t(state === "revoked" ? "重新发布会沿用同一个短链接，之前发给客户的链接会恢复可用。" : "发布后得到一个短链接和二维码，复制到 WhatsApp 或邮件里就能发。")}</p>
        </Said>
      )}

      <div key="settings" className="relative">
        <SaveForm save={(live ? actions.save : actions.publish).bind(null, timeZone)} fields={fields} className="space-y-5"
          labels={{ password: { label: t("访问密码"), as: "secret" }, expiresAt: { label: t("有效期至") }, requireEmail: { label: t("需要留邮箱才能查看"), as: "box" } }}>
          {!live && (
            <div key="publish" className="space-y-5">
              {warnings}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <SaveButton pendingLabel={t("发布中…")}>{t("发布")}</SaveButton>
                <WhoWillOpen />
              </div>
            </div>
          )}
          <div key="more" className="border-t border-line pt-4">
            <MoreSettings open={expired} unsaved={!!live}>
              {canManage && <>
                <PasswordSwitch hint={t(slides ? "客户打开时需要输入" : "打开链接时需要输入")} placeholder={slides ? t("例如 mueller2026") : undefined} />
                <div className="grid gap-5 sm:grid-cols-2">
                  <Field label={t("有效期至")} hint={endsWithinDay
                    ? t("现在的失效时间是 {time}（按你所在的时区）。换一个日期，就改成到那天结束时失效。过期后显示「链接已过期」。", { time: fmtDate(pub.expiresAt) })
                    : t("到那天结束时失效（按你所在的时区）。过期后显示「链接已过期」。")}>
                    <FormInput name="expiresAt" type="date" min={expired ? undefined : today} max="9999-12-31" className="input" />
                  </Field>
                </div>
                <label className="flex w-fit items-center gap-2 text-sm"><FormCheck name="requireEmail" /> {t("需要留邮箱才能查看")}</label>
                {live && <SaveButton className="btn-ghost h-9 px-4">{t("保存设置")}</SaveButton>}
              </>}
            </MoreSettings>
          </div>
        </SaveForm>
        {live && canManage && (
          <form action={actions.revoke} className="absolute right-0 top-4">
            <input type="hidden" name="id" value={deck.id} />
            <ConfirmButton className="btn-danger h-8 px-3" confirm={t("确定让这个链接失效？拿到链接的人将无法再打开。")} type="submit">{t("撤回链接")}</ConfirmButton>
          </form>
        )}
      </div>

      {/* outside the form, so that its answer stands right below its button */}
      <div key="about" className="hidden space-y-5 text-sm text-muted group-has-[details[open]]:block">
        {live && slides && (
          <div className="flex flex-wrap gap-2 text-text">
            <a className="btn-ghost h-9 px-4" href={`https://wa.me/?text=${encodeURIComponent(waText)}`} target="_blank" rel="noopener">{t("发到 WhatsApp")}</a>
            <a className="btn-ghost h-9 px-4" href={`mailto:?subject=${encodeURIComponent(deck.title)}&body=${encodeURIComponent(mailBody)}`}>{t("发邮件")}</a>
            <CopyButton text={`${deck.title}\n\n${mailBody}`} label={t("复制邮件内容")} className="btn-ghost h-9 px-4" />
          </div>
        )}
        {live && !expired && <p>{t("发布于 {a} · 最近更新 {b}", { a: fmtDate(live.publishedAt), b: fmtDate(live.updatedAt) })}</p>}
        {live && <p>{t("展会、名片、样品箱上都能贴。扫码打开计为「二维码」来源。")}</p>}
        {!slides && <p>{t("页面底部有一行说明，告诉打开的人会记录哪些访问信息。")}</p>}
        {slides && <div className="grid gap-6 sm:grid-cols-2">
          <div>
            <div className="label mb-2 text-text">{t("客户会看到什么")}</div>
            <ul className="list-disc space-y-1 pl-4">
              <li>{t("打开是一个可以滚动的网页，手机和电脑都一样；电脑上按 M 切到 16:9 放映。")}</li>
              <li>{t("WhatsApp / 邮件里显示带标题的预览卡片。")}</li>
              <li>{t("你修改后重新发布，已打开的页面 60 秒内提示刷新，不需要重发。")}</li>
              <li>{t("页面底部有一行说明，告诉客户会记录哪些访问信息；Allpage 不设第三方 Cookie。")}</li>
            </ul>
          </div>
          <div>
            <div className="label mb-2 text-text">{t("你会收到什么")}</div>
            <ul className="list-disc space-y-1 pl-4">
              <li>{t("客户首次打开 60 秒内：邮件 + 企微 / 钉钉提醒（在设置里配置）。")}</li>
              <li>{t("重复打开按「设置 → {name}」合并。", { name: t("重复打开提醒合并（分钟）") })}</li>
              <li>{t("点击 WhatsApp、下载 PDF 等按钮也会提醒。")}</li>
              <li>{t("你和同事自己打开链接不计入。")}</li>
            </ul>
          </div>
        </div>}
      </div>
    </div>
  );
}
