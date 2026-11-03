import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { invites, notifyChannels } from "@/lib/db/schema";
import { requireMembership } from "@/lib/tenant";
import { orgMembers } from "@/lib/notify";
import { LANGS } from "@/lib/templates";
import { Field, PageHeader, fmtDate } from "@/components/ui";
import { CopyButton, ConfirmButton } from "@/components/client";
import { addChannel, invite, removeChannel, removeMember, setRole, testChannel, toggleEmail, updateBrand, updateProfile } from "./actions";

export const metadata = { title: "设置" };
export const dynamic = "force-dynamic";

export default async function Settings({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const m = await requireMembership();
  const sp = await searchParams;
  const isAdmin = m.member.role === "admin";
  const people = await orgMembers(m.org.id);
  const pending = isAdmin ? await db.select().from(invites).where(and(eq(invites.orgId, m.org.id), isNull(invites.acceptedAt))) : [];
  const channels = await db.select().from(notifyChannels).where(eq(notifyChannels.orgId, m.org.id));
  const emailOn = !channels.some((c) => c.type === "email" && c.userId === m.user.id && !c.enabled);
  const hooks = channels.filter((c) => c.type !== "email" && (!c.userId || c.userId === m.user.id || isAdmin));

  return (
    <>
      <PageHeader title="设置" eyebrow={m.org.name}>品牌、团队和提醒渠道。</PageHeader>
      {sp.saved && <p className="mb-6 rounded-md bg-emerald-50 px-4 py-2 text-[13px] text-emerald-700">已保存。{sp.link && <> 邀请链接：<code className="break-all">{decodeURIComponent(sp.link)}</code> <CopyButton text={decodeURIComponent(sp.link)} className="btn-ghost h-7 ml-2" /></>}</p>}
      {sp.test && <p className={`mb-6 rounded-md px-4 py-2 text-[13px] ${sp.test === "ok" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>{sp.test === "ok" ? "测试消息已发出，去群里看看。" : `发送失败：${sp.test}`}</p>}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* 提醒 */}
        <section className="card space-y-5">
          <div><div className="label">我的提醒</div><p className="mt-1 text-[13px] text-black/60">客户首次打开你的方案时，60 秒内通知你。</p></div>
          <form action={toggleEmail} className="flex items-center justify-between gap-4 rounded-md bg-black/[.03] px-4 py-3 text-[14px]">
            <label className="flex items-center gap-2"><input type="checkbox" name="enabled" defaultChecked={emailOn} /> 邮件提醒到 {m.user.email}</label>
            <button className="btn-ghost h-8" type="submit">保存</button>
          </form>
          <ul className="space-y-2">
            {hooks.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-black/[.03] px-4 py-3 text-[14px]">
                <div><span className="pill bg-black/[.06] mr-2">{c.type === "wecom" ? "企业微信" : "钉钉"}</span>{c.userId ? "仅我" : "全公司"} · <span className="text-black/50">{c.config.webhook?.slice(0, 48)}…</span></div>
                <div className="flex gap-2">
                  <form action={testChannel}><input type="hidden" name="channelId" value={c.id} /><button className="btn-ghost h-8" type="submit">测试</button></form>
                  <form action={removeChannel}><input type="hidden" name="channelId" value={c.id} /><button className="btn-ghost h-8" type="submit">删除</button></form>
                </div>
              </li>
            ))}
          </ul>
          <form action={addChannel} className="space-y-4 border-t border-black/[.08] pt-5">
            <div className="label">添加群机器人</div>
            <div className="grid gap-4 sm:grid-cols-[120px_1fr]">
              <Field label="类型"><select name="type" className="input"><option value="wecom">企业微信</option><option value="dingtalk">钉钉</option></select></Field>
              <Field label="Webhook 地址" hint="群设置 → 群机器人 → 添加 → 复制 Webhook。钉钉机器人安全设置请选「自定义关键词：WebDeck」。"><input name="webhook" className="input" placeholder="https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…" required /></Field>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-[14px]">
              <label className="flex items-center gap-2"><input type="radio" name="scope" value="me" defaultChecked /> 只提醒我的方案</label>
              {isAdmin && <label className="flex items-center gap-2"><input type="radio" name="scope" value="org" /> 全公司的方案都发到这里</label>}
              <button className="btn-primary ml-auto" type="submit">添加</button>
            </div>
          </form>
        </section>

        {/* 我的资料 */}
        <section className="card space-y-5">
          <div><div className="label">我的资料</div><p className="mt-1 text-[13px] text-black/60">出现在方案的联系页和新建方案的模板里。</p></div>
          <form action={updateProfile} className="space-y-4">
            <Field label="名字"><input name="name" className="input" defaultValue={m.user.name ?? ""} placeholder="Lin Wei" /></Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="职位（英文）"><input name="title" className="input" defaultValue={m.member.title ?? ""} placeholder="Export Manager" /></Field>
              <Field label="WhatsApp（含国家码）"><input name="whatsapp" className="input" defaultValue={m.member.whatsapp ?? ""} placeholder="8613800000000" /></Field>
            </div>
            <button className="btn-primary" type="submit">保存</button>
          </form>
        </section>

        {/* 品牌 */}
        <section className="card space-y-5">
          <div><div className="label">公司与品牌{!isAdmin && "（仅管理员可改）"}</div><p className="mt-1 text-[13px] text-black/60">品牌色用于 Vault 主题的封面和强调色，所有业务员的方案统一。</p></div>
          <form action={updateBrand} className="space-y-4">
            <fieldset disabled={!isAdmin} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="公司名称（后台）"><input name="name" className="input" defaultValue={m.org.name} /></Field>
                <Field label="对外公司名"><input name="companyName" className="input" defaultValue={m.org.brand.companyName ?? ""} /></Field>
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="主色"><div className="flex items-center gap-2"><input type="color" name="primary" defaultValue={m.org.brand.primary ?? "#1f3a2e"} className="h-9 w-12 cursor-pointer rounded border-0 bg-transparent" /><span className="font-mono text-[12px] text-black/50">{m.org.brand.primary ?? "#1f3a2e"}</span></div></Field>
                <Field label="辅色"><div className="flex items-center gap-2"><input type="color" name="secondary" defaultValue={m.org.brand.secondary ?? "#c9a961"} className="h-9 w-12 cursor-pointer rounded border-0 bg-transparent" /><span className="font-mono text-[12px] text-black/50">{m.org.brand.secondary ?? "#c9a961"}</span></div></Field>
                <Field label="公司 WhatsApp"><input name="whatsapp" className="input" defaultValue={m.org.brand.whatsapp ?? ""} /></Field>
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="网站"><input name="website" className="input" defaultValue={m.org.brand.website ?? ""} placeholder="https://" /></Field>
                <Field label="默认语言"><select name="defaultLang" className="input" defaultValue={m.org.settings.defaultLang ?? "en"}>{LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</select></Field>
                <Field label="重复打开提醒合并（分钟）" hint="同一设备在此时间内再次打开不重复提醒"><input name="repeatNotifyMinutes" type="number" min={0} className="input" defaultValue={m.org.settings.repeatNotifyMinutes ?? 60} /></Field>
              </div>
              <input type="hidden" name="defaultTheme" value={m.org.settings.defaultTheme ?? "vault"} />
              <button className="btn-primary" type="submit">保存</button>
            </fieldset>
          </form>
        </section>

        {/* 团队 */}
        <section className="card space-y-5">
          <div><div className="label">团队</div><p className="mt-1 text-[13px] text-black/60">管理员看全公司的看板和方案；业务员只能改自己的方案。</p></div>
          <ul className="divide-y divide-black/[.06]">
            {people.map(({ member, user }) => (
              <li key={member.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[14px]">
                <div><span className="font-medium">{user.name || user.email}</span> <span className="text-black/50">{user.email}</span></div>
                <div className="flex items-center gap-2">
                  {isAdmin && member.id !== m.member.id ? (
                    <>
                      <form action={setRole} className="flex items-center gap-1"><input type="hidden" name="memberId" value={member.id} /><select name="role" defaultValue={member.role} className="input !w-auto !py-1 text-[13px]"><option value="rep">业务员</option><option value="admin">管理员</option></select><button className="btn-ghost h-8" type="submit">改</button></form>
                      <form action={removeMember}><input type="hidden" name="memberId" value={member.id} /><ConfirmButton confirm={`移除 ${user.email}？其方案会保留。`} className="btn-ghost h-8" type="submit">移除</ConfirmButton></form>
                    </>
                  ) : <span className="pill bg-black/[.06]">{member.role === "admin" ? "管理员" : "业务员"}</span>}
                </div>
              </li>
            ))}
          </ul>
          {isAdmin && (
            <>
              {pending.length > 0 && <div className="text-[13px] text-black/50">待接受：{pending.map((p) => `${p.email}（${fmtDate(p.createdAt, false)}）`).join("，")}</div>}
              <form action={invite} className="flex flex-wrap items-end gap-3 border-t border-black/[.08] pt-5">
                <div className="min-w-[220px] flex-1"><Field label="邀请同事（邮箱）"><input name="email" type="email" required className="input" placeholder="colleague@company.com" /></Field></div>
                <Field label="角色"><select name="role" className="input"><option value="rep">业务员</option><option value="admin">管理员</option></select></Field>
                <button className="btn-primary" type="submit">发送邀请</button>
              </form>
            </>
          )}
        </section>
      </div>
    </>
  );
}
