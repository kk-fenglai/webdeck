"use client";
import { useEffect, useState } from "react";
import { useT } from "@/components/i18n";
import { FormInput, SaveButton, SaveForm, useSaveForm, type FieldLabel } from "@/components/save-form";
import { updatePageInfo } from "@/app/(admin)/pages/actions";
import { reportOptions, updateReportInfo } from "@/app/(admin)/slides/actions";
import type { T } from "@/lib/i18n/core";

type Options = Awaited<ReturnType<typeof reportOptions>>;

/**
 * A page's name, and the department and period it is filed under. Filing it under a department makes it that
 * department's report, which can then be submitted; only someone who manages the page may change where it is filed.
 */
export function ReportInfo({ deck, canEdit, canManage, onSaved }: {
  deck: { id: string; space: string; title: string; departmentId: string | null; department: string; period: string; owner: string; customerName: string; customerCountry: string };
  canEdit: boolean;
  canManage: boolean;
  onSaved: () => void;
}) {
  const t = useT();
  const options = useOptions(deck.space, canManage);

  if (!canEdit) {
    const rows: [string, string][] = [["标题", deck.title], ["部门", deck.department], ["时间段", deck.period], ["负责人", deck.owner]];
    if (deck.customerName) rows.push(["客户公司", deck.customerName]);
    if (deck.customerCountry) rows.push(["客户国家 / 地区", deck.customerCountry]);
    return <InfoList rows={rows} />;
  }

  return (
    <SaveForm className="space-y-5 p-5" onSaved={onSaved} save={(edits) => updateReportInfo(deck.id, edits)}
      fields={{ title: deck.title, departmentId: deck.departmentId ?? "", period: deck.period, customerName: deck.customerName, customerCountry: deck.customerCountry }}
      labels={{
        title: { label: t("标题") }, departmentId: departmentLabel(t, deck, options), period: { label: t("时间段") },
        customerName: { label: t("客户公司") }, customerCountry: { label: t("客户国家 / 地区") },
      }}>
      <TitleField />
      <div className="grid gap-4 sm:grid-cols-2">
        <DepartmentField deck={deck} options={options} canManage={canManage} withPeriod />
      </div>
      {canManage && <p className="text-xs text-muted">{t("归入部门后，这份幻灯片就是该部门的汇报，可以提交，部门成员按部门的设置看到它。")}</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm font-semibold">
          {t("客户公司（可不填）")}
          <FormInput name="customerName" maxLength={120} className="input mt-1 block" />
        </label>
        <label className="block text-sm font-semibold">
          {t("客户国家 / 地区（可不填）")}
          <FormInput name="customerCountry" maxLength={120} className="input mt-1 block" />
        </label>
      </div>
      <p className="text-sm text-muted">{t("负责人")} · {deck.owner || "—"}</p>
      <SaveInfo />
    </SaveForm>
  );
}

/** A free page's name and the department space it is filed under; only someone who manages the page may move it. */
export function PageInfo({ deck, canEdit, canManage, onSaved }: {
  deck: { id: string; space: string; title: string; departmentId: string | null; department: string; owner: string }; canEdit: boolean; canManage: boolean; onSaved: () => void;
}) {
  const t = useT();
  const options = useOptions(deck.space, canManage);
  if (!canEdit) return <InfoList rows={[["标题", deck.title], ["部门", deck.department], ["负责人", deck.owner]]} />;
  return (
    <SaveForm className="space-y-5 p-5" onSaved={onSaved} save={(edits) => updatePageInfo(deck.id, edits)}
      fields={{ title: deck.title, departmentId: deck.departmentId ?? "" }} labels={{ title: { label: t("标题") }, departmentId: departmentLabel(t, deck, options) }}>
      <TitleField />
      <DepartmentField deck={deck} options={options} canManage={canManage} />
      <p className="text-sm text-muted">{t("负责人")} · {deck.owner || "—"}</p>
      <SaveInfo />
    </SaveForm>
  );
}

/** The departments a project can be filed under; null until they are there, or for someone who may not move it. */
function useOptions(space: string, canManage: boolean): Options | null {
  const [options, setOptions] = useState<Options | null>(null);
  useEffect(() => {
    if (!canManage) return;
    let live = true;
    reportOptions(space).then((o) => { if (live) setOptions(o); }).catch(() => { /* the department stays as it is */ });
    return () => { live = false; };
  }, [canManage, space]);
  return options;
}

type Filed = { departmentId: string | null; department: string };
const departmentLabel = (t: T, deck: Filed, options: Options | null): FieldLabel => ({
  label: t("部门"),
  as: { ...(deck.departmentId ? { [deck.departmentId]: deck.department } : {}), ...Object.fromEntries((options?.departments ?? []).map((d) => [d.id, d.name])), "": t("不归入部门"), "*": t("另一个部门") },
});

function InfoList({ rows }: { rows: [string, string][] }) {
  const t = useT();
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-3 px-5 py-4 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted">{t(k)}</dt>
          <dd className="min-w-0 break-words">{v || "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

function TitleField() {
  const t = useT();
  return (
    <label className="block text-sm font-semibold">
      {t("标题")}
      <FormInput name="title" required maxLength={120} className="input mt-1 block" />
    </label>
  );
}

function DepartmentField({ deck, options, canManage, withPeriod = false }: { deck: Filed; options: Options | null; canManage: boolean; withPeriod?: boolean }) {
  const t = useT();
  const form = useSaveForm();
  const departments = options?.departments ?? [];
  const current = form.value("departmentId");
  return (
    <>
      <label className="block text-sm font-semibold">
        {t("部门（可不选）")}
        <select name="departmentId" value={current} disabled={!canManage || options === null} className="input mt-1 block"
          onChange={(e) => form.set({ departmentId: e.target.value, ...(withPeriod ? { period: departments.find((d) => d.id === e.target.value)?.period ?? "" } : {}) })}>
          <option value="">{t("不归入部门")}</option>
          {/* the list has no archived department, and is empty until it loads */}
          {current && !departments.some((d) => d.id === current) && <option value={current}>{current === deck.departmentId ? deck.department : t("另一个部门")}</option>}
          {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      </label>
      {withPeriod && (current !== "" || !!form.mine("period")) && (
        <label className="block text-sm font-semibold">
          {t("时间段")}
          <FormInput name="period" required disabled={!canManage} className="input mt-1 block" />
        </label>
      )}
    </>
  );
}

function SaveInfo() {
  const t = useT();
  const { changed } = useSaveForm();
  return <div className="flex justify-end"><SaveButton disabled={!changed}>{t("保存")}</SaveButton></div>;
}
