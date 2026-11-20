"use client";
import { useState } from "react";
import { useFormStatus } from "react-dom";
import { useT } from "@/components/i18n";

type Option = { id: string; name: string; period: string };

const INPUT = "mt-1 block h-10 w-full border border-black bg-white px-3 text-[15px] font-normal";

/** Department + period (pre-filled from the department's cadence until the employee edits it) + optional title. */
export function NewReportForm({ action, departments, defaultDepartment }: {
  action: (formData: FormData) => Promise<void>;
  departments: Option[];
  defaultDepartment: string;
}) {
  const t = useT();
  const [department, setDepartment] = useState(defaultDepartment);
  const [period, setPeriod] = useState(departments.find((d) => d.id === defaultDepartment)?.period ?? "");
  const [periodTouched, setPeriodTouched] = useState(false);

  return (
    <form action={action} className="mt-8 max-w-[480px] space-y-6">
      <label className="block text-[14px] font-semibold">
        {t("部门")}
        <select name="departmentId" value={department} className={INPUT}
          onChange={(e) => {
            setDepartment(e.target.value);
            if (!periodTouched) setPeriod(departments.find((d) => d.id === e.target.value)?.period ?? "");
          }}>
          {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      </label>
      <label className="block text-[14px] font-semibold">
        {t("时间段")}
        <input name="period" required value={period} className={`${INPUT} font-mono`}
          onChange={(e) => { setPeriod(e.target.value); setPeriodTouched(true); }} />
      </label>
      <label className="block text-[14px] font-semibold">
        {t("标题（可选）")}
        <input name="title" maxLength={120} className={INPUT} />
        <span className="mt-1 block font-normal">{t("不填则用「部门 时间段 汇报」")}</span>
      </label>
      <Submit label={t("开始")} />
    </form>
  );
}

function Submit({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={`h-10 border border-black px-6 text-[15px] font-medium ${pending ? "border-dashed" : "bg-black text-white"}`}>
      {label}
    </button>
  );
}
