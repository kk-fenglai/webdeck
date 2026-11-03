import { redirect } from "next/navigation";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { invites, members, orgs, users } from "@/lib/db/schema";
import { currentMembership, currentUser } from "@/lib/tenant";
import { orgSlugFrom } from "@/lib/ids";
import { Field } from "@/components/ui";

export const metadata = { title: "创建公司空间" };

export default async function Onboarding({ searchParams }: { searchParams: Promise<{ invite?: string }> }) {
  const user = await currentUser();
  if (!user) redirect("/login?next=/onboarding");
  const sp = await searchParams;
  const invite = sp.invite ? (await db.select({ inv: invites, org: orgs }).from(invites).innerJoin(orgs, eq(orgs.id, invites.orgId)).where(and(eq(invites.token, sp.invite), isNull(invites.acceptedAt))).limit(1))[0] : null;
  if (!invite && (await currentMembership())) redirect("/");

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
    redirect("/");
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
    redirect("/");
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="card w-full max-w-[480px] p-8">
        <div className="label">WebDeck</div>
        {invite ? (
          <>
            <h1 className="h-serif mt-2 text-[30px]">加入 {invite.org.name}</h1>
            <p className="mt-2 text-[14px] text-black/60">你被邀请以「{invite.inv.role === "admin" ? "管理员" : "业务员"}」身份加入。登录邮箱：{user.email}</p>
            <form action={acceptInvite} className="mt-6 space-y-5">
              <input type="hidden" name="token" value={invite.inv.token} />
              <Field label="你的名字（客户会在方案里看到）"><input name="myName" className="input" defaultValue={user.name ?? ""} placeholder="例如：Lin Wei" /></Field>
              <button className="btn-primary" type="submit">加入</button>
            </form>
          </>
        ) : (
          <>
            <h1 className="h-serif mt-2 text-[30px]">创建公司空间</h1>
            <p className="mt-2 text-[14px] text-black/60">一个公司一个空间。你将成为管理员，之后可以邀请业务员。</p>
            <form action={createOrg} className="mt-6 space-y-5">
              <Field label="公司名称（中文，后台显示）"><input name="name" required className="input" placeholder="例如：杭州凯悦橱柜有限公司" /></Field>
              <Field label="对外公司名（出现在方案里）"><input name="companyName" className="input" placeholder="例如：Kaiyue Cabinetry" /></Field>
              <Field label="你的名字"><input name="myName" className="input" defaultValue={user.name ?? ""} placeholder="例如：Lin Wei" /></Field>
              <Field label="WhatsApp 号码（含国家码，可选）" hint="用于方案里的「WhatsApp 一键聊天」按钮"><input name="whatsapp" className="input" placeholder="8613800000000" /></Field>
              <button className="btn-primary" type="submit">创建并进入</button>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
