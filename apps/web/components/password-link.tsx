"use client";
import { useActionState } from "react";
import { useT } from "@/components/i18n";
import { sendPasswordLink } from "@/app/(admin)/settings/account/actions";

/** For an account without a password: one button that mails a link to set the first one, and what became of the mail. */
export function PasswordLinkForm() {
  const t = useT();
  const [state, action, pending] = useActionState(sendPasswordLink, null);
  return (
    <form action={action} className="space-y-5">
      {state && !pending && <p role={state.sent ? "status" : "alert"} className={state.sent ? "note" : "note-warn"}>{state.says}</p>}
      <div className="flex justify-end"><button className="btn-primary h-10" type="submit" disabled={pending}>{t("发送设置链接")}</button></div>
    </form>
  );
}
