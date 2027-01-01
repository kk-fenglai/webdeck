"use client";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/components/i18n";

export function OtpGate({ email }: { email: string }) {
  const t = useT();
  const router = useRouter();
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [sent, setSent] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onSend() {
    setSending(true);
    setError(null);
    setStatus(null);
    try {
      const res = await fetch("/api/site-admin/otp/send", { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; reason?: string; waitMinutes?: number };
      if (res.ok && data.ok) {
        setSent(true);
        setStatus(t("验证码已发送"));
      } else if (data.reason === "rate_limited") {
        setError(t("发送过于频繁，请 {n} 分钟后再试", { n: data.waitMinutes ?? 1 }));
      } else if (data.reason === "mail_unsure") {
        setError(t("邮件状态未知，请检查邮箱或稍后再试"));
      } else {
        setError(t("邮件发送失败，请稍后再试"));
      }
    } catch {
      setError(t("邮件发送失败，请稍后再试"));
    } finally {
      setSending(false);
    }
  }

  async function onVerify(e: FormEvent) {
    e.preventDefault();
    setVerifying(true);
    setError(null);
    setStatus(null);
    try {
      const res = await fetch("/api/site-admin/otp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; reason?: string; remaining?: number };
      if (res.ok && data.ok) {
        router.refresh();
        return;
      }
      if (data.reason === "wrong" && typeof data.remaining === "number") {
        setError(t("验证码错误，还剩 {n} 次机会", { n: data.remaining }));
      } else {
        setError(t("验证码已失效，请重新发送"));
      }
    } catch {
      setError(t("验证码已失效，请重新发送"));
    } finally {
      setVerifying(false);
    }
  }

  return (
    <div className="mx-auto max-w-[400px] py-8">
      <div className="card space-y-5">
        <div>
          <h1 className="text-[20px] font-semibold text-text">{t("验证码")}</h1>
          <div className="mt-1 text-[13px] text-muted wrap-anywhere">{email}</div>
        </div>

        <button type="button" onClick={onSend} disabled={sending} className="btn-ghost w-full">
          {sent ? t("重新发送@siteadmin") : t("发送验证码")}
        </button>

        <form onSubmit={onVerify} className="space-y-3">
          <input
            name="code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            placeholder="000000"
            aria-label={t("验证码")}
            className="input text-center tracking-[0.3em]"
          />
          <button type="submit" disabled={verifying || code.length !== 6} className="btn-primary w-full">
            {t("验证")}
          </button>
        </form>

        {status && <p role="status" className="note">{status}</p>}
        {error && <p role="alert" className="note-warn">{error}</p>}
      </div>
    </div>
  );
}
