import { redirect } from "next/navigation";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { invites, members, orgs, users } from "@/lib/db/schema";
import { currentMembership, currentUser } from "@/lib/tenant";
import { orgSlugFrom } from "@/lib/ids";
import Link from "next/link";
import { Field } from "@/components/ui";
import { getI18n } from "@/lib/i18n/server";
import { LogoMark, Wordmark } from "@/components/brand";

export async function generateMetadata() { return { title: (await getI18n()).t("创建公司空间") }; }

export default async function Onboarding({ searchParams }: { searchParams: Promise<{ invite?: string }> }) {
  const user = await currentUser();
  if (!user) redirect("/login?next=/onboarding");
  const sp = await searchParams;
  const { t } = await getI18n();
  const invite = sp.invite ? (await db.select({ inv: invites, org: orgs }).from(invites).innerJoin(orgs, eq(orgs.id, invites.orgId)).where(and(eq(invites.token, sp.invite), isNull(invites.acceptedAt))).limit(1))[0] : null;
  if (!invite && (await currentMembership())) redirect("/dashboard");

  async function createOrg(formData: FormData) {
    "use server";
    const u = await currentUser(); if (!u) redirect("/login");
    const name = String(formData.get("name") ?? "").trim();
    const companyName = String(formData.get("companyName") ?? "").trim() || name;
    const myName = String(formData.get("myName") ?? "").trim();
    const whatsapp = String(formData.get("whatsapp") ?? "").trim();
    if (!name) return;
    const [org] = await db.insert(orgs).values({ name, slug: orgSlugFrom(name), brand: { companyName, primary: "#1f3a2e", secondary: "#c9a961", whatsapp }, settings: { repeatNotifyMinutes: 60, defaultLang: "en", defaultTheme: "vault" } }).returning();
    await db.insert(members).values({ orgId: org.id, userId: u.id, role: "admin", whatsapp });
    if (myName) await db.update(users).set({ name: myName }).where(eq(users.id, u.id));
    redirect("/dashboard");
  }

  async function acceptInvite(formData: FormData) {
    "use server";
    const u = await currentUser(); if (!u) redirect("/login");
    const token = String(formData.get("token") ?? "");
    const myName = String(formData.get("myName") ?? "").trim();
    const [inv] = await db.select().from(invites).where(and(eq(invites.token, token), isNull(invites.acceptedAt))).limit(1);
    if (!inv) redirect("/onboarding");
    await db.insert(members).values({ orgId: inv.orgId, userId: u.id, role: inv.role }).onConflictDoNothing();
    await db.update(invites).set({ acceptedAt: new Date() }).where(eq(invites.id, inv.id));
    if (myName) await db.update(users).set({ name: myName }).where(eq(users.id, u.id));
    redirect("/dashboard");
  }

  return (
    <main className="relative flex min-h-screen flex-col bg-sand">
      <div className="grain pointer-events-none absolute inset-0" aria-hidden="true" />
      <header className="relative flex h-20 items-center border-b border-line px-6 lg:px-10"><Link href="/" className="flex items-center gap-2" aria-label={t("WebDeck 首页")}><LogoMark /><Wordmark /></Link></header>
      <div className="relative flex flex-1 items-center justify-center px-6 py-12">
      <div className="card w-full max-w-[520px] p-8 lg:p-10">
        <div className="eyebrow">{t(invite ? "WebDeck · 加入团队" : "WebDeck · 第一步")}</div>
        {invite ? (
          <>
            <h1 className="h-serif mt-4 text-[40px] leading-none">{t("加入")} <span className="text-rust">{invite.org.name}</span></h1>
            <p className="mt-4 text-[15px] leading-[1.55] text-body">{t("你被邀请以「{role}」身份加入。登录邮箱：{email}", { role: t(invite.inv.role === "admin" ? "管理员" : "业务员"), email: user.email ?? "" })}</p>
            <form action={acceptInvite} className="mt-8 space-y-6">
              <input type="hidden" name="token" value={invite.inv.token} />
              <Field label={t("你的名字（客户会在方案里看到）")}><input name="myName" className="input" defaultValue={user.name ?? ""} placeholder={t("例如：Lin Wei")} /></Field>
              <button className="btn-primary h-[52px] w-full text-[17px]" type="submit">{t("加入")}</button>
            </form>
          </>
        ) : (
          <>
            <h1 className="h-serif mt-4 text-[40px] leading-none">{t("创建")}<span className="text-rust">{t("公司空间")}</span></h1>
            <p className="mt-4 text-[15px] leading-[1.55] text-body">{t("一个公司一个空间。你将成为管理员，之后可以邀请业务员。")}</p>
            <form action={createOrg} className="mt-8 space-y-6">
              <Field label={t("公司名称（中文，后台显示）")}><input name="name" required className="input" placeholder={t("例如：杭州凯悦橱柜有限公司")} /></Field>
              <Field label={t("对外公司名（出现在方案里）")}><input name="companyName" className="input" placeholder={t("例如：Kaiyue Cabinetry")} /></Field>
              <Field label={t("你的名字")}><input name="myName" className="input" defaultValue={user.name ?? ""} placeholder={t("例如：Lin Wei")} /></Field>
              <Field label={t("WhatsApp 号码（含国家码，可选）")} hint={t("用于方案里的「WhatsApp 一键聊天」按钮")}><input name="whatsapp" className="input" placeholder="8613800000000" /></Field>
              <button className="btn-primary h-[52px] w-full text-[17px]" type="submit">{t("创建并进入")}</button>
            </form>
          </>
        )}
      </div>
      </div>
    </main>
  );
}
