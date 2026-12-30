"use client";
import Link from "next/link";
import { useActionState, useState } from "react";
import { useT } from "@/components/i18n";
import { RevokeTokens, UnbindProviders, type LiveToken } from "@/components/revoke-tokens";
import { Field } from "@/components/ui";
import { loginUrl } from "@/lib/next-path";
import { passwordLogin, register, sendLink, sendReset, setNewPassword } from "./actions";

const SUBMIT = "btn-primary h-[52px] w-full text-[17px]";

type Props = { next: string; passwordMin: number };

export function PasswordForm({ next, passwordMin, notice }: Props & { notice: string | null }) {
  const t = useT();
  const [state, action, pending] = useActionState(passwordLogin, null);
  const error = state ? t(state.error, { n: passwordMin, who: state.who ?? "" }) : notice;
  return (
    <form action={action} className="mt-8 space-y-6">
      <input type="hidden" name="next" value={next} />
      <Field label={t("工作邮箱")}>
        <input name="email" type="email" required autoFocus defaultValue={state?.email} autoComplete="email" placeholder="you@company.com" className="input" />
      </Field>
      <div>
        <Field label={t("密码")}>
          <input name="password" type="password" required autoComplete="current-password" className="input" />
        </Field>
        <p className="mt-2 text-right text-[14px]"><Link href={loginUrl(next, { mode: "forgot" })} className="link">{t("忘记密码？")}</Link></p>
      </div>
      {error && <p role="alert" className="note-warn">{error}</p>}
      <button className={SUBMIT} type="submit" disabled={pending}>{t("登录")}</button>
      <p className="flex justify-between text-[14px]">
        <Link href={loginUrl(next, { mode: "register" })} className="link">{t("注册新账号")}</Link>
        <Link href={loginUrl(next, { mode: "link" })} className="link">{t("用邮件链接登录")}</Link>
      </p>
    </form>
  );
}

export function LinkForm({ next, notice }: { next: string; notice: string | null }) {
  const t = useT();
  const [state, action, pending] = useActionState(sendLink, null);
  const error = state ? t(state.error) : notice;
  return (
    <form action={action} className="mt-8 space-y-6">
      <input type="hidden" name="next" value={next} />
      <Field label={t("工作邮箱")}>
        <input name="email" type="email" required autoFocus defaultValue={state?.email} placeholder="you@company.com" className="input" />
      </Field>
      {error && <p role="alert" className="note-warn">{error}</p>}
      <button className={SUBMIT} type="submit" disabled={pending}>{t("发送登录链接")}</button>
      <p className="text-[14px] text-muted">{t("无需密码。第一次登录会自动创建账号。")}<Link href={loginUrl(next)} className="link ml-1">{t("改用密码登录")}</Link></p>
    </form>
  );
}

/** Two different passwords never leave the browser, so nothing typed is lost. */
function useSamePassword() {
  const [mismatch, setMismatch] = useState(false);
  const check = (e: React.FormEvent<HTMLFormElement>) => {
    const typed = new FormData(e.currentTarget);
    const differ = typed.get("password") !== typed.get("confirm");
    setMismatch(differ);
    if (differ) e.preventDefault();
  };
  return { mismatch, check };
}

function NewPassword({ passwordMin, autoFocus }: { passwordMin: number; autoFocus?: boolean }) {
  const t = useT();
  return (
    <div className="grid items-end gap-6 sm:grid-cols-2">
      <Field label={t("密码（至少 {n} 位）", { n: passwordMin })}>
        <input name="password" type="password" required autoFocus={autoFocus} minLength={passwordMin} autoComplete="new-password" className="input" />
      </Field>
      <Field label={t("确认密码")}>
        <input name="confirm" type="password" required minLength={passwordMin} autoComplete="new-password" className="input" />
      </Field>
    </div>
  );
}

export function RegisterForm({ next, passwordMin }: Props) {
  const t = useT();
  const [state, action, pending] = useActionState(register, null);
  const { mismatch, check } = useSamePassword();
  const error = mismatch ? t("两次输入的密码不一致。") : state && !pending ? t(state.error, { n: passwordMin }) : null;
  return (
    <form action={action} onSubmit={check} className="mt-8 space-y-6">
      <input type="hidden" name="next" value={next} />
      <Field label={t("工作邮箱")}>
        <input name="email" type="email" required autoFocus defaultValue={state?.email} autoComplete="email" placeholder="you@company.com" className="input" />
      </Field>
      <Field label={t("姓名（可选）")}>
        <input name="name" autoComplete="name" defaultValue={state?.name} className="input" />
      </Field>
      <NewPassword passwordMin={passwordMin} />
      {error && <p role="alert" className="note-warn">{error}</p>}
      <button className={SUBMIT} type="submit" disabled={pending}>{t("注册并登录")}</button>
      <p className="text-[14px] text-muted">{t("已有账号？")}<Link href={loginUrl(next)} className="link">{t("去登录")}</Link></p>
    </form>
  );
}

export function ForgotForm({ next, notice }: { next: string; notice: string | null }) {
  const t = useT();
  const [state, action, pending] = useActionState(sendReset, null);
  const error = state ? t(state.error) : notice;
  return (
    <form action={action} className="mt-8 space-y-6">
      <input type="hidden" name="next" value={next} />
      <Field label={t("工作邮箱")}>
        <input name="email" type="email" required autoFocus defaultValue={state?.email} autoComplete="email" placeholder="you@company.com" className="input" />
      </Field>
      {error && <p role="alert" className="note-warn">{error}</p>}
      <button className={SUBMIT} type="submit" disabled={pending}>{t("发送重设链接")}</button>
      <p className="text-[14px]"><Link href={loginUrl(next)} className="link">{t("返回登录")}</Link></p>
    </form>
  );
}

export function ResetForm({ next, passwordMin, token, email, tokens, bound, goes }: Props & { token: string; email: string; tokens: LiveToken[]; bound: string; goes: boolean }) {
  const t = useT();
  const [state, action, pending] = useActionState(setNewPassword, null);
  const { mismatch, check } = useSamePassword();
  const error = mismatch ? t("两次输入的密码不一致。") : state && !pending ? t(state.error, { n: passwordMin }) : null;
  return (
    <form action={action} onSubmit={check} className="mt-8 space-y-6">
      <input type="hidden" name="next" value={next} />
      <input type="hidden" name="token" value={token} />
      {/* for password managers: whose password this is */}
      <input type="email" autoComplete="username" value={email} readOnly hidden />
      <NewPassword passwordMin={passwordMin} autoFocus />
      <RevokeTokens t={t} tokens={tokens} />
      <UnbindProviders t={t} who={bound} goes={goes} />
      {error && <p role="alert" className="note-warn">{error}</p>}
      <button className={SUBMIT} type="submit" disabled={pending}>{t("保存并登录")}</button>
    </form>
  );
}
