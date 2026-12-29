"use client";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { useT } from "@/components/i18n";
import { Field } from "@/components/ui";
import { createCompany, skipCompany } from "./actions";

/** Create a company, or go on without one. Both buttons send the same form, so a name typed here counts either way. */
export function CompanyForm({ userName, next }: { userName: string; next: string }) {
  const t = useT();
  const [state, action] = useActionState(createCompany, null);
  return (
    <form action={action} className="mt-8 space-y-6">
      <input type="hidden" name="next" value={next} />
      <Field label={t("你的名字")}><input name="myName" className="input" defaultValue={state?.myName ?? userName} placeholder={t("例如：Lin Wei")} /></Field>
      <Field label={t("公司名称（中文，后台显示）")}><input name="name" required className="input" defaultValue={state?.name} placeholder={t("例如：杭州凯悦橱柜有限公司")} /></Field>
      <Field label={t("对外公司名（出现在方案里）")}><input name="companyName" className="input" defaultValue={state?.companyName} placeholder={t("例如：Kaiyue Cabinetry")} /></Field>
      {state && <p role="alert" className="note-warn">{t(state.error)}</p>}
      <Buttons />
    </form>
  );
}

function Buttons() {
  const t = useT();
  const { pending } = useFormStatus();
  return (
    <>
      <button className="btn-primary h-[52px] w-full text-[17px]" type="submit" disabled={pending}>{t("创建并进入")}</button>
      <div className="border-t border-line pt-6">
        <button className="btn-ghost h-[52px] w-full text-[17px]" type="submit" formAction={skipCompany} formNoValidate disabled={pending}>{t("跳过，个人使用")}</button>
        <p className="mt-3 text-[14px] leading-[1.55] text-muted">{t("不用建公司。你发出去的页面用你的名字署名，公司信息以后可以在「设置」里补填。")}</p>
      </div>
    </>
  );
}
