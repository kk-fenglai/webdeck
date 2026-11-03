import QRCode from "qrcode";
import type { decks, publications } from "@/lib/db/schema";
import { shareUrl } from "@/lib/urls";
import { publish, revoke } from "../actions";
import { Field, fmtDate } from "@/components/ui";
import { CopyButton, ConfirmButton } from "@/components/client";

type Deck = typeof decks.$inferSelect; type Pub = typeof publications.$inferSelect;

export async function PublishPanel({ deck, pub, latestVersion, justPublished }: { deck: Deck; pub: Pub | null; latestVersion: number; justPublished: boolean }) {
  const live = pub && !pub.revokedAt;
  const url = pub ? shareUrl(pub.slug) : null;
  const qr = url ? await QRCode.toString(shareUrl(pub!.slug, "qr"), { type: "svg", margin: 1, width: 180, color: { dark: "#000000", light: "#ffffff" } }) : null;
  const waText = `${deck.title}\n${url ? shareUrl(pub!.slug, "wa") : ""}`;
  const mailBody = `Hi${deck.customerName ? " " + deck.customerName : ""},\n\nPlease find our proposal here: ${url ? shareUrl(pub!.slug, "em") : ""}\n\nIt opens on any phone, no download needed.\n`;

  return (
    <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
      <section className="card space-y-6">
        {live ? (
          <>
            {justPublished && <p className="rounded-md bg-emerald-50 px-4 py-2 text-[13px] text-emerald-700">已发布第 {pub!.version} 版。客户手里已打开的页面会在 60 秒内提示刷新。</p>}
            <div>
              <div className="label mb-2">短链接</div>
              <div className="flex flex-wrap items-center gap-2">
                <code className="rounded-md bg-black/[.05] px-3 py-2 text-[15px]">{url}</code>
                <CopyButton text={url!} label="复制链接" />
                <a className="btn-ghost" href={`https://wa.me/?text=${encodeURIComponent(waText)}`} target="_blank" rel="noopener">发到 WhatsApp</a>
                <a className="btn-ghost" href={`mailto:?subject=${encodeURIComponent(deck.title)}&body=${encodeURIComponent(mailBody)}`}>发邮件</a>
              </div>
              <p className="mt-2 text-[12px] text-black/45">线上版本：第 {pub!.version} 版 · 发布于 {fmtDate(pub!.publishedAt)} · 最近更新 {fmtDate(pub!.updatedAt)}{latestVersion > pub!.version ? ` · 编辑器已到第 ${latestVersion} 版，点下方「发布当前版本」同步` : ""}</p>
            </div>
            <div className="flex items-start gap-6">
              <div className="shrink-0 rounded-md border border-black/10 p-2" dangerouslySetInnerHTML={{ __html: qr! }} />
              <div className="text-[13px] text-black/60">
                <div className="label mb-1">二维码</div>
                展会、名片、样品箱上都能贴。扫码打开计为「二维码」来源。
                <div className="mt-3"><a className="btn-ghost" href={`data:image/svg+xml;utf8,${encodeURIComponent(qr!)}`} download={`${deck.title}-qr.svg`}>下载 SVG</a></div>
              </div>
            </div>
          </>
        ) : (
          <div>
            <div className="h-serif text-[24px]">{pub?.revokedAt ? "链接已撤回" : "还没有发布"}</div>
            <p className="mt-1 text-[14px] text-black/60">{pub?.revokedAt ? "重新发布会沿用同一个短链接，之前发给客户的链接会恢复可用。" : "发布后得到一个短链接和二维码，复制到 WhatsApp 或邮件里就能发。"}</p>
          </div>
        )}

        <form action={publish} className="space-y-5 border-t border-black/[.08] pt-6">
          <input type="hidden" name="id" value={deck.id} />
          <div className="label">访问控制（可选）</div>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label={pub?.passwordHash ? "新密码（留空保持不变）" : "访问密码"} hint={pub?.passwordHash ? "当前已设密码" : "客户打开时需要输入"}>
              <input name="password" type="text" className="input" autoComplete="off" placeholder="例如 mueller2026" />
            </Field>
            <Field label="有效期至" hint="过期后显示「链接已过期」">
              <input name="expiresAt" type="date" className="input" defaultValue={pub?.expiresAt ? pub.expiresAt.toISOString().slice(0, 10) : ""} />
            </Field>
          </div>
          <div className="flex flex-wrap gap-6 text-[14px]">
            <label className="flex items-center gap-2"><input type="checkbox" name="requireEmail" defaultChecked={pub?.requireEmail ?? false} /> 需要留邮箱才能查看</label>
            {pub?.passwordHash && <label className="flex items-center gap-2"><input type="checkbox" name="clearPassword" /> 取消密码</label>}
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="btn-primary" type="submit">{live ? (latestVersion > pub!.version ? `发布当前版本（第 ${latestVersion} 版）` : "保存设置") : "发布"}</button>
          </div>
        </form>
        {live && (
          <form action={revoke} className="border-t border-black/[.08] pt-6">
            <input type="hidden" name="id" value={deck.id} />
            <div className="flex items-center justify-between gap-4">
              <p className="text-[13px] text-black/60">让链接立即失效。适用于链接被转发给第三方，或报价已经作废。</p>
              <ConfirmButton confirm="确定让这个链接失效？客户打开时会看到「方案已撤回」。" type="submit">撤回链接</ConfirmButton>
            </div>
          </form>
        )}
      </section>

      <aside className="space-y-4 text-[13px] text-black/60">
        <div className="card">
          <div className="label mb-2">客户会看到什么</div>
          <ul className="list-disc space-y-1 pl-4">
            <li>手机上是可滚动的文章模式，电脑上是 16:9 放映模式，按 M 切换。</li>
            <li>WhatsApp / 邮件里显示带标题的预览卡片。</li>
            <li>你修改后重新发布，已打开的页面 60 秒内提示刷新，不需要重发。</li>
            <li>页面底部带隐私说明；不设第三方 Cookie。</li>
          </ul>
        </div>
        <div className="card">
          <div className="label mb-2">你会收到什么</div>
          <ul className="list-disc space-y-1 pl-4">
            <li>客户首次打开 60 秒内：邮件 + 企微 / 钉钉提醒（在设置里配置）。</li>
            <li>重复打开按「设置 → 提醒合并间隔」合并。</li>
            <li>点击 WhatsApp、下载 PDF 等按钮也会提醒。</li>
            <li>你和同事自己打开链接不计入。</li>
          </ul>
        </div>
      </aside>
    </div>
  );
}
