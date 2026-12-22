import Link from "next/link";
import { asc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { departmentMembers, departments, members, spaceSettings, users } from "@/lib/db/schema";
import { requireAdmin } from "@/lib/tenant";
import { InSpace } from "@/components/shell/in-space";
import { getI18n } from "@/lib/i18n/server";
import { DEFAULT_DOC_DEFAULTS, DEFAULT_SPACE_SETTINGS } from "@/lib/slides/permissions-core";
import { LEVEL_NAMES, LEVELS } from "@/lib/slides/sharing";
import type { Level } from "@/lib/slides/types";
import { saveDocDefaults } from "../actions";
import { archiveDepartment, saveDepartment, saveSpaceSettings, setDepartmentMember } from "./actions";

export async function generateMetadata() { return { title: (await getI18n()).t("部门与汇报权限") }; }
export const dynamic = "force-dynamic";

type Cadence = "weekly" | "monthly" | "quarterly";
const CADENCE_NAMES: Record<Cadence, string> = { weekly: "每周", monthly: "每月", quarterly: "每季度" };
const BTN = "btn-ghost !h-8 !px-3";
const BTN_PRIMARY = "btn-primary !h-8 !px-3";
const INPUT = "h-8 rounded-full border border-line bg-white px-3 text-[14px] outline-none focus:border-line-strong";
const on = (fd: FormData, k: string) => fd.get(k) === "on";

/** Departments, their members and leads, space security settings, and the company defaults for reports (org admins). */
export default async function Departments() {
  const m = await requireAdmin();
  const space = m.org.id;
  const { t } = await getI18n();
  const docDefaults = { ...DEFAULT_DOC_DEFAULTS, ...m.org.settings.docDefaults };

  const [depts, people] = await Promise.all([
    db.select().from(departments).where(eq(departments.orgId, m.org.id)).orderBy(asc(departments.sortOrder), asc(departments.name)),
    db.select({ id: users.id, name: users.name, email: users.email }).from(members).innerJoin(users, eq(users.id, members.userId)).where(eq(members.orgId, m.org.id)).orderBy(asc(users.email)),
  ]);
  const ids = depts.map((d) => d.id);
  const [memberRows, spaces] = ids.length
    ? await Promise.all([
      db.select().from(departmentMembers).where(inArray(departmentMembers.departmentId, ids)),
      db.select().from(spaceSettings).where(inArray(spaceSettings.departmentId, ids)),
    ])
    : [[], []];
  const nameOf = Object.fromEntries(people.map((p) => [p.id, p.name || p.email || ""]));

  const cadenceSelect = (value: Cadence) => (
    <select name="cadence" defaultValue={value} aria-label={t("周期")} className={INPUT}>
      {(Object.keys(CADENCE_NAMES) as Cadence[]).map((c) => <option key={c} value={c}>{t(CADENCE_NAMES[c])}</option>)}
    </select>
  );
  const levelSelect = (name: string, value: Level, levels: Level[] = LEVELS) => (
    <select name={name} defaultValue={value} className={INPUT}>
      {levels.map((l) => <option key={l} value={l}>{t(LEVEL_NAMES[l])}</option>)}
    </select>
  );
  const check = (name: string, checked: boolean, label: string) => (
    <label className="flex items-center gap-2"><input type="checkbox" name={name} defaultChecked={checked} className="accent-text" /> {label}</label>
  );

  return (
    <InSpace space={space}>
      <div className="text-[14px] text-text">
        <Link href="/settings" className="underline-offset-4 hover:underline">{t("← 设置")}</Link>
        <h1 className="mb-8 mt-4 text-[24px] font-normal">{t("部门与汇报权限")}</h1>

        <section className="space-y-4">
          <h2 className="text-[16px] font-semibold">{t("公司默认设置")}</h2>
          <form className="space-y-3" action={async (fd: FormData) => {
            "use server";
            await saveDocDefaults(space, {
              externalShare: on(fd, "externalShare"),
              addCollaborators: fd.get("addCollaborators") === "manage" ? "manage" : "edit",
              internalOnly: on(fd, "internalOnly"),
              download: fd.get("download") === "edit" ? "edit" : "download",
              watermark: on(fd, "watermark"),
            });
          }}>
            {check("externalShare", docDefaults.externalShare, t("允许对组织外分享（只有可管理的人能生成链接）"))}
            <label className="flex items-center gap-2">{t("谁能添加协作者")}
              <select name="addCollaborators" defaultValue={docDefaults.addCollaborators} className={INPUT}>
                <option value="edit">{t("可编辑及以上")}</option>
                <option value="manage">{t("仅可管理")}</option>
              </select>
            </label>
            {check("internalOnly", docDefaults.internalOnly, t("协作者只能是公司内部成员"))}
            <label className="flex items-center gap-2">{t("复制、下载、打印")}
              <select name="download" defaultValue={docDefaults.download} className={INPUT}>
                <option value="download">{t("可查看/下载及以上")}</option>
                <option value="edit">{t("可编辑及以上")}</option>
              </select>
            </label>
            {check("watermark", docDefaults.watermark, t("查看时显示水印（查看人姓名和日期）"))}
            <button type="submit" className={BTN_PRIMARY}>{t("保存")}</button>
          </form>
        </section>

        <section className="mt-10 space-y-4 border-t border-line pt-8">
          <h2 className="text-[16px] font-semibold">{t("部门")}</h2>
          <form className="flex flex-wrap items-center gap-2" action={async (fd: FormData) => {
            "use server";
            await saveDepartment(space, { name: String(fd.get("name") ?? ""), cadence: String(fd.get("cadence")) as Cadence });
          }}>
            <input name="name" required maxLength={60} placeholder={t("新部门名称")} aria-label={t("新部门名称")} className={`${INPUT} w-56`} />
            {cadenceSelect("weekly")}
            <button type="submit" className={BTN_PRIMARY}>{t("添加部门")}</button>
          </form>

          {depts.length === 0 && <p>{t("还没有部门。")}</p>}
          {depts.map((d) => {
            const deptMembers = memberRows.filter((r) => r.departmentId === d.id).sort((a, b) => (a.role === b.role ? 0 : a.role === "lead" ? -1 : 1));
            const security = { ...DEFAULT_SPACE_SETTINGS, ...spaces.find((s) => s.departmentId === d.id) };
            const outside = people.filter((p) => !deptMembers.some((r) => r.userId === p.id));
            return (
              <article key={d.id} className={`space-y-4 rounded-2xl border border-line p-4 ${d.archivedAt ? "border-dashed" : ""}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <form className="flex flex-wrap items-center gap-2" action={async (fd: FormData) => {
                    "use server";
                    await saveDepartment(space, { id: d.id, name: String(fd.get("name") ?? ""), cadence: String(fd.get("cadence")) as Cadence });
                  }}>
                    <input name="name" required maxLength={60} defaultValue={d.name} aria-label={t("部门名称")} className={`${INPUT} w-48 font-semibold`} />
                    {cadenceSelect(d.cadence)}
                    <button type="submit" className={BTN}>{t("保存")}</button>
                    <span>{t("{n} 人", { n: deptMembers.length })}{d.archivedAt && ` · ${t("已归档")}`}</span>
                  </form>
                  <form action={async () => { "use server"; await archiveDepartment(space, d.id, !d.archivedAt); }}>
                    <button type="submit" className={BTN}>{t(d.archivedAt ? "恢复" : "归档")}</button>
                  </form>
                </div>

                <div className="grid gap-6 lg:grid-cols-2">
                  <div className="space-y-2">
                    <h3 className="font-semibold">{t("成员")}</h3>
                    <ul>
                      {deptMembers.map((r) => (
                        <li key={r.userId} className="flex items-center justify-between gap-2 border-b border-line py-1.5">
                          <span className="min-w-0 truncate">{nameOf[r.userId] ?? r.userId}{r.role === "lead" && <span className="ml-2 rounded-full bg-surface px-2 text-[12px] font-semibold">{t("负责人")}</span>}</span>
                          <span className="flex gap-1">
                            <form action={async () => { "use server"; await setDepartmentMember(space, d.id, r.userId, r.role === "lead" ? "member" : "lead"); }}>
                              <button type="submit" className={BTN}>{t(r.role === "lead" ? "设为成员" : "设为负责人")}</button>
                            </form>
                            <form action={async () => { "use server"; await setDepartmentMember(space, d.id, r.userId, null); }}>
                              <button type="submit" className={BTN}>{t("移除")}</button>
                            </form>
                          </span>
                        </li>
                      ))}
                    </ul>
                    {outside.length > 0 && (
                      <form className="flex flex-wrap items-center gap-2" action={async (fd: FormData) => {
                        "use server";
                        await setDepartmentMember(space, d.id, String(fd.get("userId")), fd.get("role") === "lead" ? "lead" : "member");
                      }}>
                        <select name="userId" aria-label={t("成员")} className={`${INPUT} min-w-32 flex-1`}>
                          {outside.map((p) => <option key={p.id} value={p.id}>{p.name ? `${p.name} · ${p.email}` : p.email}</option>)}
                        </select>
                        <select name="role" aria-label={t("角色")} className={INPUT}>
                          <option value="member">{t("成员")}</option>
                          <option value="lead">{t("负责人")}</option>
                        </select>
                        <button type="submit" className={BTN}>{t("添加")}</button>
                      </form>
                    )}
                  </div>

                  <form className="space-y-2" action={async (fd: FormData) => {
                    "use server";
                    await saveSpaceSettings(space, d.id, {
                      defaultMemberLevel: String(fd.get("defaultMemberLevel")) as Level,
                      allowExternalShare: on(fd, "allowExternalShare"),
                      allowDownload: on(fd, "allowDownload"),
                      watermark: on(fd, "watermark"),
                    });
                  }}>
                    <h3 className="font-semibold">{t("空间安全设置")}</h3>
                    <label className="flex items-center gap-2">{t("部门成员默认")} {levelSelect("defaultMemberLevel", security.defaultMemberLevel)}</label>
                    <p className="text-[12px]">{t("负责人始终可管理。空间设置是上限，汇报只能更严格。")}</p>
                    {check("allowExternalShare", security.allowExternalShare, t("允许对外分享"))}
                    {check("allowDownload", security.allowDownload, t("允许下载和打印"))}
                    {check("watermark", security.watermark, t("显示水印"))}
                    <button type="submit" className={BTN}>{t("保存")}</button>
                  </form>
                </div>
              </article>
            );
          })}
        </section>
      </div>
    </InSpace>
  );
}
