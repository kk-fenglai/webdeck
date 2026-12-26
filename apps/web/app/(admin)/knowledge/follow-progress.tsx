"use client";
import { useCallback, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/components/i18n";
import { usePolling } from "@/components/use-polling";

const POLL_MS = 3_000;

/**
 * Says that files are being extracted, and loads the page again when one has moved on. The page draws it only while some
 * are, so the asking ends with them. `mark` is how far the files on the page are (progressMark).
 */
export function FollowProgress({ space, mark, files }: { space: string; mark: string; files: number }) {
  const t = useT();
  const router = useRouter();
  const [loading, start] = useTransition();
  /** Signed out, or another tab shows another space now: loading the page would put something else here. */
  const [refused, setRefused] = useState(false);
  const poll = useCallback(async () => {
    const res = await fetch(`/api/knowledge?space=${encodeURIComponent(space)}`, { cache: "no-store" }).catch(() => null);
    if (!res || res.status >= 500) return;
    if (!res.ok) return setRefused(true);
    const now = ((await res.json()) as { mark: string }).mark;
    if (now !== mark) start(() => router.refresh());
  }, [space, mark, router]);
  usePolling(poll, { active: !refused && !loading, everyMs: POLL_MS });
  return (
    <p role="status" className="mb-4 note">
      {t("正在后台抽取产品卡片，还有 {n} 个文件。", { n: files })}{" "}{t(refused ? "这个页面不再自动更新，请刷新页面看进度。" : "页面会自动更新，不用刷新。")}
    </p>
  );
}
