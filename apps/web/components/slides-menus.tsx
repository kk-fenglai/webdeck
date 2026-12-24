"use client";
import { useState } from "react";
import { useFmt, useT } from "@/components/i18n";
import type { KeptNote } from "@/lib/slides/draft";

/**
 * Version history (the "版本" dialog): one version per chat turn and per publish, and texts kept because something else
 * took their place or they were not saved over someone else's. With `restore`, every version but `current`, which the page is at, can be made the newest again.
 */
export function VersionList({ versions, current, restore, busy = false }: {
  versions: { version: number; note: string; at: string }[];
  current: number | null;
  restore?: (version: number) => void;
  busy?: boolean;
}) {
  const t = useT();
  const { fmtDate } = useFmt();
  if (versions.length === 0) return <p className="px-5 py-4 text-sm text-muted">{t("每轮对话结束会保存一个版本。")}</p>;
  const kept: Record<KeptNote, string> = {
    "kept:ai": t("AI 写的，当时没有换上"),
    "kept:theirs": t("被换掉的，别处改的那份"),
    "kept:mine": t("没有用上的，自己改的那份"),
    "kept:before-ai": t("AI 改写前"),
    "kept:before-restore": t("回退前"),
  };
  const note = (n: string) => {
    if (n === "publish") return t("发布");
    if (Object.hasOwn(kept, n)) return kept[n as KeptNote];
    const restored = n.match(/^回退到第 (\d+) 版$/);
    return restored ? t("回退到第 {n} 版", { n: restored[1] }) : n;
  };
  return (
    <ul className="px-5 py-2 text-sm">
      {versions.map((v) => (
        <li key={v.version} className="border-b border-line py-3 last:border-b-0">
          <div className="flex justify-between gap-2"><span className="font-semibold">{t("第 {n} 版", { n: v.version })}</span><span className="text-muted">{fmtDate(v.at)}</span></div>
          {v.note && <div className="truncate text-muted" title={v.note}>{note(v.note)}</div>}
          {restore && v.version !== current && (
            <button type="button" disabled={busy} onClick={() => restore(v.version)} className="btn-ghost mt-2 h-8 px-3">{t("回退到这版")}</button>
          )}
        </li>
      ))}
    </ul>
  );
}
