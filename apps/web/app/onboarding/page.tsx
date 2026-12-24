import { redirect } from "next/navigation";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { invites, orgs } from "@/lib/db/schema";
import { currentMembership, currentUser } from "@/lib/tenant";
import Link from "next/link";
import { Field } from "@/components/ui";
import { getI18n } from "@/lib/i18n/server";
import { loginUrl } from "@/lib/next-path";
import { joinTeam } from "./actions";
import { CompanyForm } from "./company-form";

export async function generateMetadata() { return { title: (await getI18n()).t("创建公司空间") }; }

export default async function Onboarding({ searchParams }: { searchParams: Promise<{ invite?: string }> }) {
  const sp = await searchParams;
  const user = await currentUser();
  if (!user) redirect(loginUrl(sp.invite ? `/onboarding?invite=${encodeURIComponent(sp.invite)}` : "/onboarding"));
  const { t } = await getI18n();
  const invite = sp.invite ? (await db.select({ inv: invites, org: orgs }).from(invites).innerJoin(orgs, eq(orgs.id, invites.orgId)).where(and(eq(invites.token, sp.invite), isNull(invites.acceptedAt))).limit(1))[0] : null;
  if (!invite && (await currentMembership())) redirect("/home");

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-6 py-12">
      <div className="w-full max-w-[400px]">
        <Link href="/" className="mb-10 block text-[17px] font-semibold" aria-label={t("WebDeck 首页")}>WebDeck</Link>
        <div className="label">{t(invite ? "WebDeck · 加入团队" : "WebDeck · 第一步")}</div>
        {invite ? (
          <>
            <h1 className="mt-2 text-[24px] font-normal">{t("加入")} <span className="font-semibold">{invite.org.name}</span></h1>
            <p className="mt-4 text-[14px] leading-[1.55] text-muted">{t("你被邀请以「{role}」身份加入。登录邮箱：{email}", { role: t(invite.inv.role === "admin" ? "管理员" : "业务员"), email: user.email ?? "" })}</p>
            <form action={joinTeam} className="mt-8 space-y-6">
              <input type="hidden" name="token" value={invite.inv.token} />
              <Field label={t("你的名字（客户会在方案里看到）")}><input name="myName" className="input" defaultValue={user.name ?? ""} placeholder={t("例如：Lin Wei")} /></Field>
              <button className="btn-primary h-[52px] w-full text-[17px]" type="submit">{t("加入")}</button>
            </form>
          </>
        ) : (
          <>
            <h1 className="mt-2 text-[24px] font-normal">{t("创建")}<span className="font-semibold">{t("公司空间")}</span></h1>
            <p className="mt-4 text-[14px] leading-[1.55] text-muted">{t("一个公司一个空间。你将成为管理员，之后可以邀请业务员。")}</p>
            <CompanyForm userName={user.name ?? ""} />
          </>
        )}
      </div>
    </main>
  );
}
