import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { apiTokens, notifyChannels } from "@/lib/db/schema";
import { currentUser, requireMembership } from "@/lib/tenant";
import { PASSWORD_MIN } from "@/lib/password";
import { Field, PageHeader } from "@/components/ui";
import { getI18n } from "@/lib/i18n/server";
import { ApiTokens } from "@/components/api-tokens";
import { appUrl } from "@/lib/urls";
import { imagesThisMonth } from "@/lib/pages/images";
import { addChannel, removeChannel, testChannel, toggleEmail } from "../actions";
import { cancelEmailChange, requestEmailChange, setLanguage, setPassword, updateProfile } from "./actions";

export async function generateMetadata() { return { title: (await getI18n()).t("个人账号") }; }
export const dynamic = "force-dynamic";

const EMAIL_NOTES: Record<string, string> = {
  sent: "确认邮件已发出。打开新邮箱里的链接后，登录邮箱才会修改。",
  changed: "登录邮箱已修改。以后请用新邮箱登录。",
  wrong: "当前密码不正确。",
  invalid: "这个邮箱地址无效，或者确认链接已经失效。",
  same: "新邮箱和现在的登录邮箱相同。",
  taken: "这个邮箱已经被另一个账号使用。",
  expired: "确认链接已过期，请重新发起修改。",
  send: "确认邮件发送失败，请稍后再试。",
};

export default async function Account({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const m = await requireMembership();
  const sp = await searchParams;
  const { lang, t, fmtDate } = await getI18n();
  const me = await currentUser();
  const isAdmin = m.member.role === "admin";
  const hasPassword = Boolean(me?.passwordHash);
  const pending = me?.pendingEmail && me.pendingEmailExpires && me.pendingEmailExpires > new Date() ? me.pendingEmail : null;
  const pwError = sp.pw === "wrong" ? t("当前密码不正确。") : sp.pw === "short" ? t("新密码至少 {n} 位。", { n: PASSWORD_MIN }) : sp.pw === "mismatch" ? t("两次输入的新密码不一致。") : null;
  const emailNote = sp.em && EMAIL_NOTES[sp.em] ? t(EMAIL_NOTES[sp.em]) : null;
  const tokens = await db.select({ id: apiTokens.id, name: apiTokens.name, prefix: apiTokens.prefix, createdAt: apiTokens.createdAt, lastUsedAt: apiTokens.lastUsedAt }).from(apiTokens)
    .where(and(eq(apiTokens.userId, m.user.id), eq(apiTokens.orgId, m.org.id), isNull(apiTokens.revokedAt))).orderBy(apiTokens.createdAt);
  const channels = await db.select().from(notifyChannels).where(eq(notifyChannels.orgId, m.org.id));
  const emailOn = !channels.some((c) => c.type === "email" && c.userId === m.user.id && !c.enabled);
  const myImages = await imagesThisMonth(m.org.id, m.user.id);
  const hooks = channels.filter((c) => c.type !== "email" && (!c.userId || c.userId === m.user.id || isAdmin));

  return (
    <>
      <PageHeader title={t("个人账号")} eyebrow={m.user.email}>{t("你的资料、登录方式、界面语言和提醒。")}</PageHeader>
      {sp.saved && <p className="mb-6 note">{t("已保存。")}</p>}
      {sp.test && <p className="mb-6 rounded-[4px] bg-surface px-4 py-2 text-[14px] text-text">{sp.test === "ok" ? t("测试消息已发出，去群里看看。") : `${t("发送失败")}: ${sp.test}`}</p>}

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card space-y-5">
          <div><div className="label">{t("我的资料")}</div><p className="mt-1 text-[14px] text-muted">{t("出现在方案的联系页和新建方案的模板里。")}</p></div>
          <form action={updateProfile} className="space-y-4">
            <Field label={t("名字")}><input name="name" className="input" defaultValue={m.user.name ?? ""} placeholder="Lin Wei" /></Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("职位（英文）")}><input name="title" className="input" defaultValue={m.member.title ?? ""} placeholder="Export Manager" /></Field>
              <Field label={t("WhatsApp（含国家码）")}><input name="whatsapp" className="input" defaultValue={m.member.whatsapp ?? ""} placeholder="8613800000000" /></Field>
            </div>
            <button className="btn-primary" type="submit">{t("保存")}</button>
          </form>
          <form action={setLanguage} className="space-y-4 border-t border-line pt-5">
            <div><div className="label">{t("界面语言")}</div><p className="mt-1 text-[14px] text-muted">{t("记在你的账号上，换一台设备登录也一样。")}</p></div>
            <div className="flex flex-wrap items-center gap-4 text-[14px]">
              <label className="flex items-center gap-2"><input type="radio" name="lang" value="zh" defaultChecked={lang === "zh"} /> 中文</label>
              <label className="flex items-center gap-2"><input type="radio" name="lang" value="en" defaultChecked={lang === "en"} /> English</label>
              <button className="btn-ghost ml-auto h-8" type="submit">{t("保存")}</button>
            </div>
          </form>
          <div className="border-t border-line pt-5 text-[14px]"><div className="label">{t("AI 图片")}</div><p className="mt-1 text-muted">{t("本月 AI 生成图片：{n} 张", { n: myImages })}</p></div>
        </section>

        <section className="card space-y-5">
          <div><div className="label">{t("登录邮箱")}</div><p className="mt-1 text-[14px] text-muted">{t("现在用 {email} 登录。改成新邮箱前，要先打开发到新邮箱的确认链接。", { email: m.user.email })}</p></div>
          {emailNote && <p className="note">{emailNote}</p>}
          {pending ? (
            <form action={cancelEmailChange} className="flex flex-wrap items-center justify-between gap-3 rounded-[4px] bg-surface px-4 py-3 text-[14px]">
              <span>{t("等待 {email} 确认，{date} 前有效。", { email: pending, date: fmtDate(me!.pendingEmailExpires!) })}</span>
              <button className="btn-ghost h-8" type="submit">{t("取消修改")}</button>
            </form>
          ) : (
            <form action={requestEmailChange} className="space-y-4">
              <Field label={t("新邮箱")}><input name="email" type="email" className="input" autoComplete="email" required /></Field>
              {hasPassword && <Field label={t("当前密码")}><input name="current" type="password" className="input" autoComplete="current-password" required /></Field>}
              <button className="btn-primary" type="submit">{t("发送确认邮件")}</button>
            </form>
          )}
          <form action={setPassword} className="space-y-4 border-t border-line pt-5">
            <div><div className="label">{t("登录密码")}</div><p className="mt-1 text-[14px] text-muted">{t(hasPassword ? "修改用于邮箱 + 密码登录的密码。" : "还没有设置密码。设置后可以用邮箱 + 密码登录，邮件链接登录照常可用。")}</p></div>
            {hasPassword && <Field label={t("当前密码")}><input name="current" type="password" className="input" autoComplete="current-password" required /></Field>}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("新密码（至少 {n} 位）", { n: PASSWORD_MIN })}><input name="password" type="password" className="input" minLength={PASSWORD_MIN} autoComplete="new-password" required /></Field>
              <Field label={t("确认新密码")}><input name="confirm" type="password" className="input" minLength={PASSWORD_MIN} autoComplete="new-password" required /></Field>
            </div>
            {pwError && <p className="text-[14px] text-text">{pwError}</p>}
            <button className="btn-primary" type="submit">{t(hasPassword ? "修改密码" : "设置密码")}</button>
          </form>
        </section>

        <section className="card space-y-5">
          <div><div className="label">{t("我的提醒")}</div><p className="mt-1 text-[14px] text-muted">{t("有人首次打开你发布的内容时，60 秒内通知你。")}</p></div>
          <form action={toggleEmail} className="flex items-center justify-between gap-4 rounded-[4px] bg-surface px-4 py-3 text-[14px]">
            <label className="flex items-center gap-2"><input type="checkbox" name="enabled" defaultChecked={emailOn} /> {t("邮件提醒到 {email}", { email: m.user.email })}</label>
            <button className="btn-ghost h-8" type="submit">{t("保存")}</button>
          </form>
          <ul className="space-y-2">
            {hooks.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] bg-surface px-4 py-3 text-[14px]">
                <div><span className="pill mr-2">{t(c.type === "wecom" ? "企业微信" : "钉钉")}</span>{t(c.userId ? "仅我" : "全公司")} · <span className="text-muted">{c.config.webhook?.slice(0, 48)}…</span></div>
                <div className="flex gap-2">
                  <form action={testChannel}><input type="hidden" name="channelId" value={c.id} /><button className="btn-ghost h-8" type="submit">{t("测试")}</button></form>
                  <form action={removeChannel}><input type="hidden" name="channelId" value={c.id} /><button className="btn-ghost h-8" type="submit">{t("删除")}</button></form>
                </div>
              </li>
            ))}
          </ul>
          <form action={addChannel} className="space-y-4 border-t border-line pt-5">
            <div className="label">{t("添加群机器人")}</div>
            <div className="grid gap-4 sm:grid-cols-[120px_1fr]">
              <Field label={t("类型")}><select name="type" className="input"><option value="wecom">{t("企业微信")}</option><option value="dingtalk">{t("钉钉")}</option></select></Field>
              <Field label={t("Webhook 地址")} hint={t("群设置 → 群机器人 → 添加 → 复制 Webhook。钉钉机器人安全设置请选「自定义关键词：WebDeck」。")}><input name="webhook" className="input" placeholder="https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…" required /></Field>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-[14px]">
              <label className="flex items-center gap-2"><input type="radio" name="scope" value="me" defaultChecked /> {t("只提醒我发布的")}</label>
              {isAdmin && <label className="flex items-center gap-2"><input type="radio" name="scope" value="org" /> {t("全公司发布的都发到这里")}</label>}
              <button className="btn-primary ml-auto" type="submit">{t("添加")}</button>
            </div>
          </form>
        </section>

        <ApiTokens endpoint={appUrl("/api/mcp")} tokens={tokens.map((k) => ({ id: k.id, name: k.name, prefix: k.prefix, createdAt: fmtDate(k.createdAt), lastUsedAt: k.lastUsedAt ? fmtDate(k.lastUsedAt) : null }))} />
      </div>
    </>
  );
}
