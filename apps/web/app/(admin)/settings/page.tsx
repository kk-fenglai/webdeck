import Link from "next/link";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { invites } from "@/lib/db/schema";
import { billing } from "@/lib/charging";
import { balanceOf } from "@/lib/ledger";
import { dollars } from "@/lib/receipt";
import { requireMembership } from "@/lib/tenant";
import { inviteEnds, inviteLink, type Invite } from "@/lib/invites";
import { orgMembers } from "@/lib/notify";
import { imagesThisMonth } from "@/lib/pages/images";
import { LANGS } from "@/lib/templates";
import { DEFAULT_BRAND } from "@/lib/brand-defaults";
import { Field, PageHeader } from "@/components/ui";
import { getI18n } from "@/lib/i18n/server";
import { InSpace } from "@/components/shell/in-space";
import { CopyButton, ConfirmButton } from "@/components/client";
import { FormInput, FormSelect, SaveButton, SaveForm } from "@/components/save-form";
import { brandFields } from "@/lib/form-fields";
import { errorInUrl, sentence } from "@/lib/i18n/errors";
import { invite, removeMember, resendInvite, setRole, updateBrand, withdrawInvite } from "./actions";

export async function generateMetadata() { return { title: (await getI18n()).t("设置") }; }
export const dynamic = "force-dynamic";

/** What is said instead of "saved" when the invitation's mail did not go out, or may not have. */
const INVITE_NOTES = new Map([
  ["invite-not-sent", "邀请已建好，但邮件没有发出去。请把下面的链接发给对方。"],
  ["invite-unsure", "邀请已建好，但不确定邮件有没有发出去。请直接把下面的链接发给对方。"],
]);

export default async function Settings({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const m = await requireMembership();
  const space = m.org.id;
  const sp = await searchParams;
  const { t, lang, fmtDate } = await getI18n();
  const inviteNote = INVITE_NOTES.get(sp.saved ?? "");
  const isAdmin = m.member.role === "admin";
  const people = await orgMembers(m.org.id);
  const balance = billing() ? await balanceOf(m.user.id) : 0;
  const orgImages = isAdmin ? await imagesThisMonth(m.org.id) : 0;
  const pending = isAdmin ? await db.select().from(invites).where(and(eq(invites.orgId, m.org.id), isNull(invites.acceptedAt))).orderBy(asc(invites.createdAt)) : [];
  const invited = pending.find((p) => p.id === sp.invite);

  const now = new Date();
  const over = (p: Invite) => inviteEnds(p) <= now;
  const lasts = (p: Invite) => {
    const date = fmtDate(inviteEnds(p), false);
    return over(p) ? t("已过期（{date}）", { date }) : p.anyEmail ? t("旧邀请：拿到链接的人都能用，{date} 失效", { date }) : t("只有这个邮箱能用，{date} 失效", { date });
  };

  const brandLabels = {
    name: { label: t("公司名称（后台）") }, companyName: { label: t("对外公司名") }, primary: { label: t("主色") }, secondary: { label: t("辅色") }, website: { label: t("网站") },
    defaultLang: { label: t("默认语言"), as: Object.fromEntries(LANGS.map((l) => [l.code, l.label])) }, repeatNotifyMinutes: { label: t("重复打开提醒合并（分钟）") },
  };
  const error = errorInUrl(sp.error);

  return (
    <InSpace space={space}>
      <PageHeader title={t("设置")} eyebrow={m.org.name}>{t("公司品牌和团队。")}</PageHeader>
      {error && <p className="mb-6 note-warn">{sentence(lang, error)}</p>}
      {sp.saved && <p className="mb-6 note">{inviteNote ? <span role="alert" className="block font-semibold">{t(inviteNote)}</span> : t("已保存。")}{invited && <> {t("邀请链接：")}<code className="break-all">{inviteLink(invited.token)}</code> <CopyButton text={inviteLink(invited.token)} className="btn-ghost h-7 ml-2" /></>}</p>}

      <Link href="/settings/account" className="card mb-6 flex items-center justify-between gap-4 text-[14px]">
        <span><span className="label block">{t("个人账号")}</span><span className="mt-1 block text-muted">{t("你的资料、登录方式、界面语言和提醒。")}</span></span>
        <span aria-hidden="true">→</span>
      </Link>

      {billing() && (
        <Link href="/settings/balance" className="card mb-6 flex items-center justify-between gap-4 text-[14px]">
          <span><span className="label block">{t("余额")}</span><span className="mt-1 block text-muted">{t("还剩 {amount}。看每一笔花费和充值。", { amount: dollars(balance) })}</span></span>
          <span aria-hidden="true">→</span>
        </Link>
      )}

      {isAdmin && (
        <Link href="/settings/departments" className="card mb-6 flex items-center justify-between gap-4 text-[14px]">
          <span><span className="label block">{t("部门与汇报权限")}</span><span className="mt-1 block text-muted">{t("部门、成员和负责人，空间安全设置，汇报的公司默认权限。")}</span></span>
          <span aria-hidden="true">→</span>
        </Link>
      )}

      {isAdmin && (
        <div className="card mb-6 text-[14px]"><div className="label">{t("AI 图片")}</div><p className="mt-1 text-muted">{t("本月全公司 AI 生成图片：{n} 张", { n: orgImages })}</p></div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* 品牌 */}
        <section className="card space-y-5">
          <div><div className="label">{t("公司与品牌")}{!isAdmin && t("（仅管理员可改）")}</div><p className="mt-1 text-[14px] text-muted">{t("品牌色用于 Vault 主题的封面和强调色，所有业务员的方案统一。")}</p></div>
          {m.org.settings.personalOf && <p className="note">{t("这是个人空间，发出去的页面用你的名字署名。填上对外公司名并保存，就改用公司署名；已经发出的链接要重新发布。")}</p>}
          <SaveForm fields={brandFields(m.org)} labels={brandLabels} save={updateBrand.bind(null, space)} className="space-y-4">
            <fieldset disabled={!isAdmin} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t("公司名称（后台）")}><FormInput name="name" className="input" /></Field>
                <Field label={t("对外公司名")}><FormInput name="companyName" className="input" /></Field>
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label={t("主色")}><div className="flex items-center gap-2"><FormInput type="color" name="primary" className="h-9 w-12 cursor-pointer rounded border-0 bg-transparent" /><span className="text-[12px] text-muted">{m.org.brand.primary ?? DEFAULT_BRAND.primary}</span></div></Field>
                <Field label={t("辅色")}><div className="flex items-center gap-2"><FormInput type="color" name="secondary" className="h-9 w-12 cursor-pointer rounded border-0 bg-transparent" /><span className="text-[12px] text-muted">{m.org.brand.secondary ?? DEFAULT_BRAND.secondary}</span></div></Field>
                <Field label={t("网站")}><FormInput name="website" className="input" placeholder="https://" /></Field>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t("默认语言")}><FormSelect name="defaultLang" className="input">{LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</FormSelect></Field>
                <Field label={t("重复打开提醒合并（分钟）")} hint={t("同一设备在此时间内再次打开不重复提醒")}><FormInput name="repeatNotifyMinutes" type="number" min={0} className="input" /></Field>
              </div>
              <SaveButton>{t("保存")}</SaveButton>
            </fieldset>
          </SaveForm>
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
                      <form action={setRole.bind(null, space)} className="flex items-center gap-1"><input type="hidden" name="memberId" value={member.id} /><select name="role" defaultValue={member.role} className="input !w-auto !py-1 text-[14px]"><option value="rep">{t("业务员")}</option><option value="admin">{t("管理员")}</option></select><button className="btn-ghost h-8" type="submit">{t("改")}</button></form>
                      <form action={removeMember.bind(null, space)}><input type="hidden" name="memberId" value={member.id} /><ConfirmButton confirm={t("移除 {email}？其方案会保留。再请回来时，要重新分部门、重新授权，群机器人和访问令牌也要重新添加。", { email: user.email ?? "" })} className="btn-ghost h-8" type="submit">{t("移除")}</ConfirmButton></form>
                    </>
                  ) : <span className="pill">{t(member.role === "admin" ? "管理员" : "业务员")}</span>}
                </div>
              </li>
            ))}
          </ul>
          {isAdmin && (
            <>
              {pending.length > 0 && (
                <div className="border-t border-line pt-5">
                  <div className="label">{t("待接受的邀请")}</div>
                  <ul className="mt-1 divide-y divide-line">
                    {pending.map((p) => (
                      <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[14px]">
                        <div className="min-w-0"><span className="font-medium wrap-anywhere">{p.email}</span> <span className="text-muted">{t(p.role === "admin" ? "管理员" : "业务员")}</span><span className="block text-muted">{lasts(p)}</span></div>
                        <div className="flex flex-wrap items-center gap-2">
                          {!over(p) && <CopyButton text={inviteLink(p.token)} label="复制链接" className="btn-ghost h-8 px-4" />}
                          <form action={resendInvite.bind(null, space)}><input type="hidden" name="inviteId" value={p.id} /><ConfirmButton confirm={t("重新发邀请给 {email}？以前的链接会马上作废。", { email: p.email })} className="btn-ghost h-8 px-4" type="submit">{t("重发")}</ConfirmButton></form>
                          <form action={withdrawInvite.bind(null, space)}><input type="hidden" name="inviteId" value={p.id} /><ConfirmButton confirm={t("撤回发给 {email} 的邀请？链接会马上作废。", { email: p.email })} className="btn-ghost h-8 px-4" type="submit">{t("撤回")}</ConfirmButton></form>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <form action={invite.bind(null, space)} className="flex flex-wrap items-end gap-3 border-t border-line pt-5">
                <div className="min-w-[220px] flex-1"><Field label={t("邀请同事（邮箱）")}><input name="email" type="email" required className="input" placeholder="colleague@company.com" /></Field></div>
                <Field label={t("角色")}><select name="role" className="input"><option value="rep">{t("业务员")}</option><option value="admin">{t("管理员")}</option></select></Field>
                <button className="btn-primary" type="submit">{t("发送邀请")}</button>
              </form>
            </>
          )}
        </section>
      </div>
    </InSpace>
  );
}
