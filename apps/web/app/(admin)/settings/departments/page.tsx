import Link from "next/link";
import { asc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { departmentMembers, departments, members, spaceSettings, users } from "@/lib/db/schema";
import { requireAdmin } from "@/lib/tenant";
import { InSpace } from "@/components/shell/in-space";
import { getI18n } from "@/lib/i18n/server";
import { LEVEL_NAMES, LEVELS } from "@/lib/slides/sharing";
import { FieldsWhenReady, FormCheck, FormInput, FormSelect, SaveButton, SaveForm } from "@/components/save-form";
import { departmentFields, docDefaultFields, NEW_DEPARTMENT, spaceFields } from "@/lib/form-fields";
import { saveDocDefaults } from "../actions";
import { addDepartment, archiveDepartment, saveDepartment, saveSpaceSettings, setDepartmentMember } from "./actions";
import { LevelNote } from "./level-note";
import { DEFAULT_DOC_DEFAULTS } from "@/lib/slides/permissions-core";

export async function generateMetadata() { return { title: (await getI18n()).t("部门与汇报权限") }; }
export const dynamic = "force-dynamic";

type Cadence = "weekly" | "monthly" | "quarterly";
const CADENCE_NAMES: Record<Cadence, string> = { weekly: "每周", monthly: "每月", quarterly: "每季度" };
const BTN = "btn-ghost !h-8 !px-3";
const BTN_PRIMARY = "btn-primary !h-8 !px-3";
const INPUT = "h-8 max-w-full rounded-full border border-line bg-white px-3 text-[14px] outline-none focus:border-line-strong";

/** Departments, their members and leads, space security settings, and the company defaults for reports (org admins). */
export default async function Departments() {
  const m = await requireAdmin();
  const space = m.org.id;
  const { t } = await getI18n();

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

  const cadences = (Object.keys(CADENCE_NAMES) as Cadence[]).map((c) => <option key={c} value={c}>{t(CADENCE_NAMES[c])}</option>);
  const words = (names: Record<string, string>) => Object.fromEntries(Object.entries(names).map(([k, v]) => [k, t(v)]));
  const box = (label: string) => ({ label, as: "box" as const });
  const docLabels = {
    externalShare: box(t("允许对组织外分享（只有可管理的人能生成链接）")), addCollaborators: { label: t("谁能添加协作者"), as: words({ edit: "可编辑及以上", manage: "仅可管理" }) },
    download: { label: t("复制、下载、打印"), as: words({ download: "可查看/下载及以上", edit: "可编辑及以上" }) },
    watermark: box(t("查看时显示水印（查看人姓名和日期）")),
  };
  const departmentLabels = { name: { label: t("部门名称") }, cadence: { label: t("周期"), as: words(CADENCE_NAMES) } };
  const spaceLabels = {
    defaultMemberLevel: { label: t("部门成员默认"), as: words(LEVEL_NAMES) }, allowExternalShare: box(t("允许对外分享")), allowDownload: box(t("允许下载和打印")), watermark: box(t("显示水印")),
  };
  const check = (name: string, label: string) => (
    <label className="flex items-center gap-2"><FormCheck name={name} className="accent-text" /> {label}</label>
  );

  return (
    <InSpace space={space}>
      <div className="text-[14px] text-text">
        <Link href="/settings" className="underline-offset-4 hover:underline">{t("← 设置")}</Link>
        <h1 className="mb-8 mt-4 text-[24px] font-normal">{t("部门与汇报权限")}</h1>

        <section className="space-y-4">
          <h2 className="text-[16px] font-semibold">{t("公司默认设置")}</h2>
          <SaveForm fields={docDefaultFields(m.org)} labels={docLabels} save={saveDocDefaults.bind(null, space)} className="space-y-3">
            {check("externalShare", t("允许对组织外分享（只有可管理的人能生成链接）"))}
            <label className="flex flex-wrap items-center gap-2">{t("谁能添加协作者")}
              <FormSelect name="addCollaborators" className={INPUT}>
                <option value="edit">{t("可编辑及以上")}</option>
                <option value="manage">{t("仅可管理")}</option>
              </FormSelect>
            </label>
            <label className="flex flex-wrap items-center gap-2">{t("复制、下载、打印")}
              <FormSelect name="download" className={INPUT}>
                <option value="download">{t("可查看/下载及以上")}</option>
                <option value="edit">{t("可编辑及以上")}</option>
              </FormSelect>
            </label>
            {check("watermark", t("查看时显示水印（查看人姓名和日期）"))}
            <SaveButton className={BTN_PRIMARY}>{t("保存")}</SaveButton>
          </SaveForm>
        </section>

        <section className="mt-10 space-y-4 border-t border-line pt-8">
          <h2 className="text-[16px] font-semibold">{t("部门")}</h2>
          <SaveForm fields={NEW_DEPARTMENT} labels={departmentLabels} save={addDepartment.bind(null, space)} className="flex flex-wrap items-center gap-2">
            <FieldsWhenReady>
              <FormInput name="name" required maxLength={60} placeholder={t("新部门名称")} aria-label={t("新部门名称")} className={`${INPUT} w-56`} />
              <FormSelect name="cadence" aria-label={t("周期")} className={INPUT}>{cadences}</FormSelect>
            </FieldsWhenReady>
            <SaveButton className={BTN_PRIMARY}>{t("添加部门")}</SaveButton>
          </SaveForm>

          {depts.length === 0 && <p>{t("还没有部门。")}</p>}
          {depts.length > 0 && (
            <ul className="space-y-1 text-[12px]">
              <li>{t("部门负责人可以管理可见范围是「{name}」的汇报。", { name: t("继承部门空间") })}</li>
              <li>{t("对外分享：公司和部门都允许才行。")}</li>
              <li>{t("下载：部门不允许时，只有可管理的人能下载；允许时，按公司的设置。")}</li>
              <li>{t("水印：公司或部门有一处打开就显示。")}</li>
            </ul>
          )}
          {depts.map((d) => {
            const deptMembers = memberRows.filter((r) => r.departmentId === d.id).sort((a, b) => (a.role === b.role ? 0 : a.role === "lead" ? -1 : 1));
            const outside = people.filter((p) => !deptMembers.some((r) => r.userId === p.id));
            return (
              <article key={d.id} className={`space-y-4 rounded-2xl border border-line p-4 ${d.archivedAt ? "border-dashed" : ""}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <SaveForm fields={departmentFields(d)} labels={departmentLabels} save={saveDepartment.bind(null, space, d.id)} className="flex flex-wrap items-center gap-2">
                    <FormInput name="name" required maxLength={60} aria-label={t("部门名称")} className={`${INPUT} w-48 font-semibold`} />
                    <FormSelect name="cadence" aria-label={t("周期")} className={INPUT}>{cadences}</FormSelect>
                    <SaveButton className={BTN}>{t("保存")}</SaveButton>
                    <span>{t("{n} 人", { n: deptMembers.length })}{d.archivedAt && ` · ${t("已归档")}`}</span>
                  </SaveForm>
                  <form action={async () => { "use server"; await archiveDepartment(space, d.id, !d.archivedAt); }}>
                    <button type="submit" className={BTN}>{t(d.archivedAt ? "恢复" : "归档")}</button>
                  </form>
                </div>

                <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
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

                  <SaveForm fields={spaceFields(spaces.find((s) => s.departmentId === d.id))} labels={spaceLabels} save={saveSpaceSettings.bind(null, space, d.id)} className="space-y-2">
                    <h3 className="font-semibold">{t("空间安全设置")}</h3>
                    <label className="flex flex-wrap items-center gap-2">{t("部门成员默认")} <FormSelect name="defaultMemberLevel" className={INPUT}>{LEVELS.map((l) => <option key={l} value={l}>{t(LEVEL_NAMES[l])}</option>)}</FormSelect></label>
                    <LevelNote docDefaults={{ ...DEFAULT_DOC_DEFAULTS, ...m.org.settings.docDefaults }} />
                    {check("allowExternalShare", t("允许对外分享"))}
                    {check("allowDownload", t("允许下载和打印"))}
                    {check("watermark", t("显示水印"))}
                    <SaveButton className={BTN}>{t("保存")}</SaveButton>
                  </SaveForm>
                </div>
              </article>
            );
          })}
        </section>
      </div>
    </InSpace>
  );
}
