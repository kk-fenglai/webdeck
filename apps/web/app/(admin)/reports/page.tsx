import Link from "next/link";
import { and, asc, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { decks, departments, users } from "@/lib/db/schema";
import { requireMembership } from "@/lib/tenant";
import { levelFor } from "@/lib/reports/permissions";
import { getI18n } from "@/lib/i18n/server";

export async function generateMetadata() { return { title: (await getI18n()).t("汇报") }; }
export const dynamic = "force-dynamic";

const BTN = "inline-flex h-9 items-center border border-black px-4 text-[14px] font-medium";

export default async function Reports({ searchParams }: { searchParams: Promise<{ department?: string; period?: string }> }) {
  const m = await requireMembership();
  const sp = await searchParams;
  const { t, fmtDate } = await getI18n();
  const department = sp.department ?? "";
  const period = (sp.period ?? "").trim();

  const [depts, rows] = await Promise.all([
    db.select({ id: departments.id, name: departments.name }).from(departments).where(eq(departments.orgId, m.org.id)).orderBy(asc(departments.sortOrder), asc(departments.name)),
    db.select({ deck: decks, department: departments.name, owner: users.name, ownerEmail: users.email })
      .from(decks).innerJoin(users, eq(users.id, decks.ownerId)).leftJoin(departments, eq(departments.id, decks.departmentId))
      .where(and(eq(decks.orgId, m.org.id), eq(decks.kind, "report"), department ? eq(decks.departmentId, department) : undefined, period ? eq(decks.period, period) : undefined))
      .orderBy(desc(decks.updatedAt)),
  ]);
  const levels = await Promise.all(rows.map((r) => levelFor(m.user.id, m.org.id, r.deck)));
  const visible = rows.filter((_, i) => levels[i]);

  return (
    <div className="bw border border-black bg-white p-6 text-black lg:p-10">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-black pb-6">
        <h1 className="text-[32px] font-semibold leading-none">{t("汇报")}</h1>
        <Link href="/reports/new" className={`${BTN} bg-black text-white`}>{t("新建汇报")}</Link>
      </div>

      <form className="mt-6 flex flex-wrap items-center gap-3 text-[14px]" method="get">
        <select name="department" defaultValue={department} aria-label={t("部门")} className="h-9 border border-black bg-white px-2">
          <option value="">{t("全部部门")}</option>
          {depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <input name="period" defaultValue={period} placeholder={t("时间段，如 2026-Q4")} aria-label={t("时间段")} className="h-9 w-48 border border-black bg-white px-2" />
        <button type="submit" className={BTN}>{t("筛选")}</button>
        {(department || period) && <Link href="/reports" className="underline underline-offset-4">{t("清除")}</Link>}
      </form>

      {visible.length === 0 ? (
        <p className="mt-10 text-[15px]">{t(department || period ? "没有符合条件的汇报。" : "还没有汇报。新建一份，把材料拖进对话框就能开始。")}</p>
      ) : (
        <table className="mt-6 w-full text-[14px]">
          <thead>
            <tr className="border-b border-black text-left">
              <th className="py-2 pr-4 font-semibold">{t("汇报")}</th>
              <th className="py-2 pr-4 font-semibold">{t("部门")}</th>
              <th className="py-2 pr-4 font-semibold">{t("时间段")}</th>
              <th className="py-2 pr-4 font-semibold">{t("状态")}</th>
              <th className="py-2 font-semibold">{t("更新")}</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={r.deck.id} className="border-b border-black">
                <td className="py-3 pr-4">
                  <Link href={`/reports/${r.deck.id}`} className="font-medium underline-offset-4 hover:underline">{r.deck.title}</Link>
                  <div className="text-[12px]">{r.owner || r.ownerEmail}</div>
                </td>
                <td className="py-3 pr-4">{r.department ?? "—"}</td>
                <td className="py-3 pr-4 font-mono">{r.deck.period ?? "—"}</td>
                <td className="py-3 pr-4">
                  {r.deck.submittedAt
                    ? <span className="bg-black px-2 py-0.5 text-white">{t("已提交")}</span>
                    : <span className="border border-black px-2 py-0.5">{t("草稿")}</span>}
                </td>
                <td className="py-3">{fmtDate(r.deck.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
