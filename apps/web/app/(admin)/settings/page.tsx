import Link from "next/link";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { apiTokens, invites, notifyChannels } from "@/lib/db/schema";
import { currentUser, requireMembership } from "@/lib/tenant";
import { PASSWORD_MIN } from "@/lib/password";
import { orgMembers } from "@/lib/notify";
import { LANGS } from "@/lib/templates";
import { DEFAULT_BRAND } from "@/lib/brand-defaults";
import { Field, PageHeader } from "@/components/ui";
import { getI18n } from "@/lib/i18n/server";
import { CopyButton, ConfirmButton } from "@/components/client";
import { ApiTokens } from "@/components/api-tokens";
import { appUrl } from "@/lib/urls";
import { addChannel, invite, removeChannel, removeMember, setPassword, setRole, testChannel, toggleEmail, updateBrand, updateProfile } from "./actions";

export async function generateMetadata() { return { title: (await getI18n()).t("设置") }; }
export const dynamic = "force-dynamic";

export default async function Settings({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const m = await requireMembership();
  const sp = await searchParams;
  const { t, fmtDate } = await getI18n();
  const isAdmin = m.member.role === "admin";
  const hasPassword = Boolean((await currentUser())?.passwordHash);
  const pwError = sp.pw === "wrong" ? t("当前密码不正确。") : sp.pw === "short" ? t("新密码至少 {n} 位。", { n: PASSWORD_MIN }) : sp.pw === "mismatch" ? t("两次输入的新密码不一致。") : null;
  const people = await orgMembers(m.org.id);
  const pending = isAdmin ? await db.select().from(invites).where(and(eq(invites.orgId, m.org.id), isNull(invites.acceptedAt))) : [];
  const tokens = await db.select({ id: apiTokens.id, name: apiTokens.name, prefix: apiTokens.prefix, createdAt: apiTokens.createdAt, lastUsedAt: apiTokens.lastUsedAt }).from(apiTokens)
    .where(and(eq(apiTokens.userId, m.user.id), eq(apiTokens.orgId, m.org.id), isNull(apiTokens.revokedAt))).orderBy(apiTokens.createdAt);
  const channels = await db.select().from(notifyChannels).where(eq(notifyChannels.orgId, m.org.id));
  const emailOn = !channels.some((c) => c.type === "email" && c.userId === m.user.id && !c.enabled);
  const hooks = channels.filter((c) => c.type !== "email" && (!c.userId || c.userId === m.user.id || isAdmin));

  return (
    <>
      <PageHeader title={t("设置")} eyebrow={m.org.name}>{t("品牌、团队和提醒渠道。")}</PageHeader>
      {sp.saved && <p className="mb-6 note">{t("已保存。")}{sp.link && <> {t("邀请链接：")}<code className="break-all">{decodeURIComponent(sp.link)}</code> <CopyButton text={decodeURIComponent(sp.link)} className="btn-ghost h-7 ml-2" /></>}</p>}
      {sp.test && <p className={`mb-6 rounded-[4px] px-4 py-2 text-[14px] ${sp.test === "ok" ? "bg-surface text-text" : "bg-surface text-text"}`}>{sp.test === "ok" ? t("测试消息已发出，去群里看看。") : `${t("发送失败")}: ${sp.test}`}</p>}

      {isAdmin && (
        <Link href="/settings/departments" className="card mb-6 flex items-center justify-between gap-4 text-[14px]">
          <span><span className="label block">{t("部门与汇报权限")}</span><span className="mt-1 block text-muted">{t("部门、成员和负责人，空间安全设置，汇报的公司默认权限。")}</span></span>
          <span aria-hidden="true">→</span>
        </Link>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <ApiTokens endpoint={appUrl("/api/mcp")} tokens={tokens.map((k) => ({ id: k.id, name: k.name, prefix: k.prefix, createdAt: fmtDate(k.createdAt), lastUsedAt: k.lastUsedAt ? fmtDate(k.lastUsedAt) : null }))} />
        {/* 提醒 */}
        <section className="card space-y-5">
          <div><div className="label">{t("我的提醒")}</div><p className="mt-1 text-[14px] text-muted">{t("客户首次打开你的方案时，60 秒内通知你。")}</p></div>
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
              <label className="flex items-center gap-2"><input type="radio" name="scope" value="me" defaultChecked /> {t("只提醒我的方案")}</label>
              {isAdmin && <label className="flex items-center gap-2"><input type="radio" name="scope" value="org" /> {t("全公司的方案都发到这里")}</label>}
              <button className="btn-primary ml-auto" type="submit">{t("添加")}</button>
            </div>
          </form>
        </section>

        {/* 我的资料 */}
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

        {/* 品牌 */}
        <section className="card space-y-5">
          <div><div className="label">{t("公司与品牌")}{!isAdmin && t("（仅管理员可改）")}</div><p className="mt-1 text-[14px] text-muted">{t("品牌色用于 Vault 主题的封面和强调色，所有业务员的方案统一。")}</p></div>
          <form action={updateBrand} className="space-y-4">
            <fieldset disabled={!isAdmin} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t("公司名称（后台）")}><input name="name" className="input" defaultValue={m.org.name} /></Field>
                <Field label={t("对外公司名")}><input name="companyName" className="input" defaultValue={m.org.brand.companyName ?? ""} /></Field>
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label={t("主色")}><div className="flex items-center gap-2"><input type="color" name="primary" defaultValue={m.org.brand.primary ?? DEFAULT_BRAND.primary} className="h-9 w-12 cursor-pointer rounded border-0 bg-transparent" /><span className="text-[12px] text-muted">{m.org.brand.primary ?? DEFAULT_BRAND.primary}</span></div></Field>
                <Field label={t("辅色")}><div className="flex items-center gap-2"><input type="color" name="secondary" defaultValue={m.org.brand.secondary ?? DEFAULT_BRAND.secondary} className="h-9 w-12 cursor-pointer rounded border-0 bg-transparent" /><span className="text-[12px] text-muted">{m.org.brand.secondary ?? DEFAULT_BRAND.secondary}</span></div></Field>
                <Field label={t("公司 WhatsApp")}><input name="whatsapp" className="input" defaultValue={m.org.brand.whatsapp ?? ""} /></Field>
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label={t("网站")}><input name="website" className="input" defaultValue={m.org.brand.website ?? ""} placeholder="https://" /></Field>
                <Field label={t("默认语言")}><select name="defaultLang" className="input" defaultValue={m.org.settings.defaultLang ?? "en"}>{LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</select></Field>
                <Field label={t("重复打开提醒合并（分钟）")} hint={t("同一设备在此时间内再次打开不重复提醒")}><input name="repeatNotifyMinutes" type="number" min={0} className="input" defaultValue={m.org.settings.repeatNotifyMinutes ?? 60} /></Field>
              </div>
              <input type="hidden" name="defaultTheme" value={m.org.settings.defaultTheme ?? "vault"} />
              <button className="btn-primary" type="submit">{t("保存")}</button>
            </fieldset>
          </form>
        </section>

        {/* 团队 */}
        <section className="card space-y-5">
          <div><div className="label">{t("团队")}</div><p className="mt-1 text-[14px] text-muted">{t("管理员看全公司的看板和方案；业务员只能改自己的方案。")}</p></div>
          <ul className="divide-y divide-line">
            {people.map(({ member, user }) => (
              <li key={member.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[14px]">
                <div><span className="font-medium">{user.name || user.email}</span> <span className="text-muted">{user.email}</span></div>
                <div className="flex items-center gap-2">
                  {isAdmin && member.id !== m.member.id ? (
                    <>
                      <form action={setRole} className="flex items-center gap-1"><input type="hidden" name="memberId" value={member.id} /><select name="role" defaultValue={member.role} className="input !w-auto !py-1 text-[14px]"><option value="rep">{t("业务员")}</option><option value="admin">{t("管理员")}</option></select><button className="btn-ghost h-8" type="submit">{t("改")}</button></form>
                      <form action={removeMember}><input type="hidden" name="memberId" value={member.id} /><ConfirmButton confirm={t("移除 {email}？其方案会保留。", { email: user.email ?? "" })} className="btn-ghost h-8" type="submit">{t("移除")}</ConfirmButton></form>
                    </>
                  ) : <span className="pill">{t(member.role === "admin" ? "管理员" : "业务员")}</span>}
                </div>
              </li>
            ))}
          </ul>
          {isAdmin && (
            <>
              {pending.length > 0 && <div className="text-[14px] text-muted">{t("待接受：")}{pending.map((p) => `${p.email} (${fmtDate(p.createdAt, false)})`).join(", ")}</div>}
              <form action={invite} className="flex flex-wrap items-end gap-3 border-t border-line pt-5">
                <div className="min-w-[220px] flex-1"><Field label={t("邀请同事（邮箱）")}><input name="email" type="email" required className="input" placeholder="colleague@company.com" /></Field></div>
                <Field label={t("角色")}><select name="role" className="input"><option value="rep">{t("业务员")}</option><option value="admin">{t("管理员")}</option></select></Field>
                <button className="btn-primary" type="submit">{t("发送邀请")}</button>
              </form>
            </>
          )}
        </section>
      </div>
    </>
  );
}
