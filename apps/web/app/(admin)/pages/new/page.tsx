import Link from "next/link";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { departments } from "@/lib/db/schema";
import { requireMembership } from "@/lib/tenant";
import { InSpace } from "@/components/shell/in-space";
import { getI18n } from "@/lib/i18n/server";
import { createPage } from "../actions";
import { errorInUrl, sentence } from "@/lib/i18n/errors";

export async function generateMetadata() { return { title: (await getI18n()).t("新建自由页面") }; }
export const dynamic = "force-dynamic";

/** A free page by name, optionally filed under a department; its studio then writes it with the AI. */
export default async function NewPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const m = await requireMembership();
  const sp = await searchParams;
  const error = errorInUrl(sp.error);
  const { t, lang } = await getI18n();
  const depts = await db.select({ id: departments.id, name: departments.name }).from(departments)
    .where(and(eq(departments.orgId, m.org.id), isNull(departments.archivedAt))).orderBy(asc(departments.sortOrder), asc(departments.name));

  return (
    <InSpace space={m.org.id}>
      <div>
        <h1 className="mb-8 mt-4 text-[24px] font-normal">{t("新建自由页面")}</h1>
        {error && <p className="mb-6 note-warn text-[14px]">{sentence(lang, error)}</p>}
        <form action={createPage.bind(null, m.org.id)} className="max-w-[480px] space-y-6">
          <label className="block text-[14px] font-semibold">
            {t("工程名称")}
            <input name="title" required maxLength={120} className="input mt-1 block" />
          </label>
          {depts.length > 0 && (
            <label className="block text-[14px] font-semibold">
              {t("部门（可不选）")}
              <select name="departmentId" defaultValue="" className="input mt-1 block">
                <option value="">{t("不归入部门")}</option>
                {depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </label>
          )}
          <button type="submit" className="btn-primary">{t("创建并进入工作台")}</button>
        </form>
        <Link href="/pages/import" className="mt-6 inline-block text-sm text-muted underline-offset-4 hover:underline">{t("已有做好的网页？粘贴或上传")}</Link>
      </div>
    </InSpace>
  );
}
