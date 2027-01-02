"use client";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/components/i18n";

export function SuspendControls({
  userId,
  suspended,
}: {
  userId: string;
  suspended: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!suspended && reason.trim().length === 0) {
      setError(t("请填写停用原因"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const endpoint = suspended
        ? `/api/site-admin/users/${encodeURIComponent(userId)}/restore`
        : `/api/site-admin/users/${encodeURIComponent(userId)}/suspend`;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && data.ok) {
        setConfirming(false);
        setReason("");
        router.refresh();
        return;
      }
      if (res.status === 409) {
        setError(t("账号状态已变化，请刷新页面"));
        setConfirming(false);
        router.refresh();
        return;
      }
      if (res.status === 403 && data.error === "2fa_required") {
        router.refresh();
        return;
      }
      if (res.status === 403) {
        setError(t("不能停用站长账号"));
        return;
      }
      if (res.status === 400) {
        setError(t("请填写停用原因"));
        return;
      }
      setError(t("操作失败，请稍后再试"));
    } catch {
      setError(t("操作失败，请稍后再试"));
    } finally {
      setBusy(false);
    }
  }

  if (!confirming) {
    return (
      <div className="space-y-3">
        <button
          type="button"
          onClick={() => {
            setConfirming(true);
            setError(null);
          }}
          className={suspended ? "btn-primary" : "btn-danger"}
        >
          {suspended ? t("恢复账号") : t("停用账号")}
        </button>
        {error && <p role="alert" className="note-warn">{error}</p>}
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="card max-w-[480px] space-y-4">
      <div className="space-y-2">
        <label htmlFor="site-admin-reason" className="block text-[13px] font-medium text-text">
          {suspended ? t("恢复原因（选填）") : t("停用原因")}
        </label>
        <textarea
          id="site-admin-reason"
          name="reason"
          rows={3}
          maxLength={500}
          required={!suspended}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={suspended ? t("恢复账号") : t("请输入停用原因")}
          className="input h-auto py-2.5"
        />
      </div>

      {error && <p role="alert" className="note-warn">{error}</p>}

      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={busy || (!suspended && reason.trim().length === 0)}
          className="btn-primary"
        >
          {suspended ? t("确认恢复") : t("确认停用")}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setConfirming(false);
            setReason("");
            setError(null);
          }}
          className="btn-ghost"
        >
          {t("取消")}
        </button>
      </div>
    </form>
  );
}
