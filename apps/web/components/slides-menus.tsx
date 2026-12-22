"use client";
import { useState } from "react";
import { useFmt, useT } from "@/components/i18n";

/**
 * Version history (the "版本" dialog): one version per chat turn and per publish. With `restore`, every version but the
 * newest can be made the newest again.
 */
export function VersionList({ versions, restore, busy = false }: {
  versions: { version: number; note: string; at: string }[];
  restore?: (version: number) => void;
  busy?: boolean;
}) {
  const t = useT();
  const { fmtDate } = useFmt();
  if (versions.length === 0) return <p className="px-5 py-4 text-sm text-muted">{t("每轮对话结束会保存一个版本。")}</p>;
  const note = (n: string) => {
    if (n === "publish") return t("发布");
    const restored = n.match(/^回退到第 (\d+) 版$/);
    return restored ? t("回退到第 {n} 版", { n: restored[1] }) : n;
  };
  return (
    <ul className="px-5 py-2 text-sm">
      {versions.map((v, i) => (
        <li key={v.version} className="border-b border-line py-3 last:border-b-0">
          <div className="flex justify-between gap-2"><span className="font-semibold">{t("第 {n} 版", { n: v.version })}</span><span className="text-muted">{fmtDate(v.at)}</span></div>
          {v.note && <div className="truncate text-muted" title={v.note}>{note(v.note)}</div>}
          {restore && i > 0 && (
            <button type="button" disabled={busy} onClick={() => restore(v.version)} className="btn-ghost mt-2 h-8 px-3">{t("回退到这版")}</button>
          )}
        </li>
      ))}
    </ul>
  );
}
