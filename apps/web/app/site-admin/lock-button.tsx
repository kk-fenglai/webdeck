"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/components/i18n";

export function LockButton() {
  const t = useT();
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function onLock() {
    setBusy(true);
    try {
      await fetch("/api/site-admin/logout", { method: "POST" });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <button type="button" onClick={onLock} disabled={busy} className="btn-ghost h-10 px-4">
      {t("退出验证")}
    </button>
  );
}
