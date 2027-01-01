import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { givenName } from "@/lib/author";
import { db } from "@/lib/db";
import { findInvite, maskEmail } from "@/lib/invites";
import { currentMembership, currentUser } from "@/lib/tenant";
import Link from "next/link";
import { SubmitButton } from "@/components/client";
import { Field } from "@/components/ui";
import { msg, sentence } from "@/lib/i18n/errors";
import { getI18n } from "@/lib/i18n/server";
import { loginUrl, onboardingUrl, safeNext } from "@/lib/next-path";
import { switchSpace } from "@/app/(admin)/space-actions";
import { unusedSince } from "@/lib/unused-account";
import { changeAccount, haveAccount, joinTeam } from "./actions";
import { CompanyForm } from "./company-form";

type Params = { searchParams: Promise<{ invite?: string; next?: string; unsure?: string }> };

export async function generateMetadata({ searchParams }: Params) {
  const { invite } = await searchParams;
  return { title: (await getI18n()).t(invite === undefined ? "创建公司空间" : "加入团队") };
}

const BIG = "h-[52px] w-full text-[17px]";
const TEXT = "mt-4 text-[14px] leading-[1.55] text-muted wrap-anywhere";

/** Making a company, or answering an invitation. Whoever comes with an invitation, whatever became of it, is never asked to make a company. */
export default async function Onboarding({ searchParams }: Params) {
  const { invite, next, unsure } = await searchParams;
  const token = invite === undefined ? null : String(invite);
  const user = await currentUser();
  if (!user) redirect(loginUrl(token === null ? onboardingUrl(next) : `/onboarding?invite=${encodeURIComponent(token)}`));
  if (token === null && (await currentMembership())) redirect(safeNext(next));
  const { lang, t } = await getI18n();

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-6 py-12">
      <div className="w-full max-w-[400px]">
        <Link href="/" className="mb-10 block text-[17px] font-semibold" aria-label={t("Allpage 首页")}>Allpage</Link>
        <div className="label">{t(token === null ? "Allpage · 第一步" : "Allpage · 加入团队")}</div>
        {token === null ? (
          <>
            <h1 className="mt-2 text-[24px] font-normal">{t("创建")}<span className="font-semibold">{t("公司空间")}</span></h1>
            {await newAccount(user, { next: safeNext(next) })}
            <p className={TEXT}>{t("一个公司一个空间。你将成为管理员，之后可以邀请业务员。")}</p>
            <CompanyForm userName={user.name ?? ""} next={safeNext(next)} />
          </>
        ) : await answer(token, user, unsure !== undefined && <p role="alert" className="note-warn mt-6">{sentence(lang, msg("step.unknown"))}</p>)}
      </div>
    </main>
  );
}

/** For someone without a space: which account this is, and the way to the one they may already have. */
async function newAccount(user: { id: string; email: string | null }, on: { next: string } | { token: string }): Promise<ReactNode> {
  const { t } = await getI18n();
  return (
    <form action={haveAccount} className="note mt-6 wrap-anywhere">
      {Object.entries(on).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      <p>{t("正在用 {email} 新建账号。", { email: user.email ?? "" })}</p>
      <p className="mt-2"><SubmitButton className="link">{t("我已经有账号")}</SubmitButton></p>
      <p className="mt-1 text-[13px] text-muted">{t(await unusedSince(db, user.id) ? "会退出登录，并删掉这个还没用过的新账号。" : "会退出登录，让你换一个账号。")}</p>
    </form>
  );
}

async function answer(token: string, user: { id: string; email: string | null; name: string | null }, note: ReactNode): Promise<ReactNode> {
  const { t } = await getI18n();
  const found = await findInvite(db, token, user);
  const org = found.org && givenName(found.org);
  const says = (title: string, text: string, first?: ReactNode) => (
    <>
      <h1 className="mt-2 text-[24px] font-normal wrap-anywhere">{title}</h1>
      <p className={TEXT}>{text}</p>
      <div className="mt-8 space-y-3">{first}</div>
    </>
  );
  const change = (look: "btn-primary" | "btn-ghost") => (
    <form action={changeAccount}><input type="hidden" name="token" value={token} /><SubmitButton className={`${look} ${BIG}`}>{t("换账号登录")}</SubmitButton></form>
  );

  if (found.state === "ok") return (
    <>
      <h1 className="mt-2 text-[24px] font-normal">{t("加入")} <span className="font-semibold">{org ?? "Allpage"}</span></h1>
      <p className={TEXT}>{t("你被邀请以「{role}」身份加入。登录邮箱：{email}", { role: t(found.inv.role === "admin" ? "管理员" : "业务员"), email: user.email ?? "" })}</p>
      {note}
      {!(await currentMembership()) && await newAccount(user, { token })}
      <form action={joinTeam} className="mt-8 space-y-6">
        <input type="hidden" name="token" value={token} />
        <Field label={t("你的名字（客户会在方案里看到）")}><input name="myName" className="input" defaultValue={user.name ?? ""} placeholder={t("例如：Lin Wei")} /></Field>
        <button className={`btn-primary ${BIG}`} type="submit">{t("加入")}</button>
      </form>
    </>
  );
  if (found.state === "member") return says(org ? t("你已经是 {org} 的成员", { org }) : t("你已经是成员了"), t("不用再接受邀请，直接进入就可以。"),
    <form action={switchSpace.bind(null, found.org.id)}><SubmitButton className={`btn-primary ${BIG}`}>{t("进入")}</SubmitButton></form>);
  if (found.state === "other-email") {
    const who = { invited: maskEmail(found.inv.email), email: user.email ?? "" };
    return says(t("这个邀请是发给另一个邮箱的"),
      org ? t("邀请发给了 {invited}，你现在登录的是 {email}。请换成受邀的邮箱登录；没有账号就用它注册。也可以请 {org} 的管理员按你现在的邮箱重新邀请。", { ...who, org })
        : t("邀请发给了 {invited}，你现在登录的是 {email}。请换成受邀的邮箱登录；没有账号就用它注册。也可以请邀请你的人按你现在的邮箱重新邀请。", who),
      change("btn-primary"));
  }

  const home = (await currentMembership()) && <Link href="/home" className={`btn-primary ${BIG}`}>{t("回到首页")}</Link>;
  const rest = <>{home}{change(home ? "btn-ghost" : "btn-primary")}</>;
  return found.state === "expired"
    ? says(t("这个邀请已经过期"), org ? t("请联系 {org} 的管理员，重新发一次邀请。", { org }) : t("请联系邀请你的人，重新发一次邀请。"), rest)
    : says(t("这个邀请用不了"), t("它可能已经用过，或者已被管理员撤回或重发。请打开最新的一封邀请邮件，或请公司管理员再发一次。"), rest);
}
