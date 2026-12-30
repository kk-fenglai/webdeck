"use client";
import { useCallback, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/components/i18n";
import { usePolling } from "@/components/use-polling";

const POLL_MS = 3_000;
/** About two minutes. */
const MOST = 40;

/** Loads the page again until the payment is in the balance: then the page no longer draws this. `late` when it takes too long. */
export function FollowPayment({ late }: { late: ReactNode }) {
  const t = useT();
  const router = useRouter();
  const [loading, start] = useTransition();
  const [asked, setAsked] = useState(0);
  const poll = useCallback(() => { setAsked((n) => n + 1); start(() => router.refresh()); }, [router]);
  usePolling(poll, { active: !loading && asked < MOST, everyMs: POLL_MS });
  return <p role="status" className="mt-4 note">{asked < MOST ? t("正在确认付款，页面会自动更新。") : late}</p>;
}
