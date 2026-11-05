import QRCode from "qrcode";
import type { decks, publications } from "@/lib/db/schema";
import { shareUrl } from "@/lib/urls";
import { publish, revoke } from "../actions";
import { Field } from "@/components/ui";
import { getI18n } from "@/lib/i18n/server";
import { CopyButton, ConfirmButton } from "@/components/client";

type Deck = typeof decks.$inferSelect; type Pub = typeof publications.$inferSelect;

export async function PublishPanel({ deck, pub, latestVersion, justPublished }: { deck: Deck; pub: Pub | null; latestVersion: number; justPublished: boolean }) {
  const { t, fmtDate } = await getI18n();
  const live = pub && !pub.revokedAt;
  const url = pub ? shareUrl(pub.slug) : null;
  const qr = url ? await QRCode.toString(shareUrl(pub!.slug, "qr"), { type: "svg", margin: 1, width: 180, color: { dark: "#16140f", light: "#fffdf8" } }) : null;
  const waText = `${deck.title}\n${url ? shareUrl(pub!.slug, "wa") : ""}`;
  const mailBody = `Hi${deck.customerName ? " " + deck.customerName : ""},\n\nPlease find our proposal here: ${url ? shareUrl(pub!.slug, "em") : ""}\n\nIt opens on any phone, no download needed.\n`;

  return (
    <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
      <section className="card space-y-6">
        {live ? (
          <>
            {justPublished && <p className="note">{t("已发布第 {n} 版。客户手里已打开的页面会在 60 秒内提示刷新。", { n: pub!.version })}</p>}
            <div>
              <div className="label mb-2">{t("短链接")}</div>
              <div className="flex flex-wrap items-center gap-2">
                <code className="rounded-[4px] bg-sand/60 px-3 py-2 text-[15px]">{url}</code>
                <CopyButton text={url!} label={t("复制链接")} />
                <a className="btn-ghost" href={`https://wa.me/?text=${encodeURIComponent(waText)}`} target="_blank" rel="noopener">{t("发到 WhatsApp")}</a>
                <a className="btn-ghost" href={`mailto:?subject=${encodeURIComponent(deck.title)}&body=${encodeURIComponent(mailBody)}`}>{t("发邮件")}</a>
              </div>
              <p className="mt-2 text-[12px] text-ash">{t("线上版本：第 {n} 版 · 发布于 {a} · 最近更新 {b}", { n: pub!.version, a: fmtDate(pub!.publishedAt), b: fmtDate(pub!.updatedAt) })}{latestVersion > pub!.version ? " · " + t("编辑器已到第 {n} 版，点下方「发布当前版本」同步", { n: latestVersion }) : ""}</p>
            </div>
            <div className="flex items-start gap-6">
              <div className="shrink-0 rounded-[4px] border border-line p-2" dangerouslySetInnerHTML={{ __html: qr! }} />
              <div className="text-[13px] text-body">
                <div className="label mb-1">{t("二维码")}</div>
                {t("展会、名片、样品箱上都能贴。扫码打开计为「二维码」来源。")}
                <div className="mt-3"><a className="btn-ghost" href={`data:image/svg+xml;utf8,${encodeURIComponent(qr!)}`} download={`${deck.title}-qr.svg`}>{t("下载 SVG")}</a></div>
              </div>
            </div>
          </>
        ) : (
          <div>
            <div className="h-serif text-[24px]">{t(pub?.revokedAt ? "链接已撤回" : "还没有发布")}</div>
            <p className="mt-1 text-[14px] text-body">{t(pub?.revokedAt ? "重新发布会沿用同一个短链接，之前发给客户的链接会恢复可用。" : "发布后得到一个短链接和二维码，复制到 WhatsApp 或邮件里就能发。")}</p>
          </div>
        )}

        <form action={publish} className="space-y-5 border-t border-line pt-6">
          <input type="hidden" name="id" value={deck.id} />
          <div className="label">{t("访问控制（可选）")}</div>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label={t(pub?.passwordHash ? "新密码（留空保持不变）" : "访问密码")} hint={t(pub?.passwordHash ? "当前已设密码" : "客户打开时需要输入")}>
              <input name="password" type="text" className="input" autoComplete="off" placeholder={t("例如 mueller2026")} />
            </Field>
            <Field label={t("有效期至")} hint={t("过期后显示「链接已过期」")}>
              <input name="expiresAt" type="date" className="input" defaultValue={pub?.expiresAt ? pub.expiresAt.toISOString().slice(0, 10) : ""} />
            </Field>
          </div>
          <div className="flex flex-wrap gap-6 text-[14px]">
            <label className="flex items-center gap-2"><input type="checkbox" name="requireEmail" defaultChecked={pub?.requireEmail ?? false} /> {t("需要留邮箱才能查看")}</label>
            {pub?.passwordHash && <label className="flex items-center gap-2"><input type="checkbox" name="clearPassword" /> {t("取消密码")}</label>}
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="btn-primary" type="submit">{live ? (latestVersion > pub!.version ? t("发布当前版本（第 {n} 版）", { n: latestVersion }) : t("保存设置")) : t("发布")}</button>
          </div>
        </form>
        {live && (
          <form action={revoke} className="border-t border-line pt-6">
            <input type="hidden" name="id" value={deck.id} />
            <div className="flex items-center justify-between gap-4">
              <p className="text-[13px] text-body">{t("让链接立即失效。适用于链接被转发给第三方，或报价已经作废。")}</p>
              <ConfirmButton confirm={t("确定让这个链接失效？客户打开时会看到「方案已撤回」。")} type="submit">{t("撤回链接")}</ConfirmButton>
            </div>
          </form>
        )}
      </section>

      <aside className="space-y-4 text-[13px] text-body">
        <div className="card">
          <div className="label mb-2">{t("客户会看到什么")}</div>
          <ul className="list-disc space-y-1 pl-4">
            <li>{t("手机上是可滚动的文章模式，电脑上是 16:9 放映模式，按 M 切换。")}</li>
            <li>{t("WhatsApp / 邮件里显示带标题的预览卡片。")}</li>
            <li>{t("你修改后重新发布，已打开的页面 60 秒内提示刷新，不需要重发。")}</li>
            <li>{t("页面底部带隐私说明；不设第三方 Cookie。")}</li>
          </ul>
        </div>
        <div className="card">
          <div className="label mb-2">{t("你会收到什么")}</div>
          <ul className="list-disc space-y-1 pl-4">
            <li>{t("客户首次打开 60 秒内：邮件 + 企微 / 钉钉提醒（在设置里配置）。")}</li>
            <li>{t("重复打开按「设置 → 提醒合并间隔」合并。")}</li>
            <li>{t("点击 WhatsApp、下载 PDF 等按钮也会提醒。")}</li>
            <li>{t("你和同事自己打开链接不计入。")}</li>
          </ul>
        </div>
      </aside>
    </div>
  );
}
