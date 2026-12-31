"use client";
import { useState } from "react";
import { useFmt, useT } from "@/components/i18n";
import { BY_HAND, IMPORTED } from "@/lib/pages/finished";
import type { KeptNote } from "@/lib/slides/draft";
import { hasEarlier, joinVersions, type VersionRow } from "@/lib/slides/version-list";

/**
 * Version history (the "版本" dialog): one version per chat turn and per publish, and texts kept because something else
 * took their place or they were not saved over someone else's. With `restore`, every version but `current`, which the page is at, can be made the newest again.
 * `paid`: writing is charged, so it says that going back returns no money.
 * `newest` are the ones the page came with; the ones before those come from `earlier`. `live` is the one the link opens.
 */
export function VersionList({ versions: newest, earlier: readEarlier, current, live, restore, busy = false, paid = false }: {
  versions: VersionRow[];
  earlier: (before: number) => Promise<VersionRow[]>;
  current: number | null;
  live: number | null;
  restore?: (version: VersionRow) => void;
  busy?: boolean;
  paid?: boolean;
}) {
  const [listed, setListed] = useState(newest);
  const [reading, setReading] = useState<"busy" | "failed" | null>(null);
  const versions = joinVersions(newest, listed);
  const more = async () => {
    setReading("busy");
    try {
      const earlier = await readEarlier(versions[versions.length - 1].version);
      setListed([...versions, ...earlier]);
      setReading(null);
    } catch {
      setReading("failed");
    }
  };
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
    if (n === IMPORTED) return t("粘贴或上传的网页");
    if (n === BY_HAND) return t("改了文字");
    if (Object.hasOwn(kept, n)) return kept[n as KeptNote];
    const restored = n.match(/^回退到第 (\d+) 版$/);
    return restored ? t("回退到第 {n} 版", { n: restored[1] }) : n;
  };
  const tag = (v: VersionRow) => (v.version === live ? t("线上") : v.published ? t("发布过") : null);
  return (<>
    {paid && restore && <p className="px-5 pt-4 text-sm text-muted">{t("回退不退钱。")}</p>}
    <ul className="px-5 py-2 text-sm">
      {versions.map((v) => (
        <li key={v.version} className="border-b border-line py-3 last:border-b-0">
          <div className="flex justify-between gap-2"><span className="font-semibold">{t("第 {n} 版", { n: v.version })}{tag(v) && <span className="ml-2 rounded-full bg-surface px-2 py-0.5 text-xs font-normal">{tag(v)}</span>}</span><span className="text-muted">{fmtDate(v.at)}</span></div>
          {v.note && !(v.note === "publish" && tag(v)) && <div className="truncate text-muted" title={v.note}>{note(v.note)}</div>}
          {restore && v.version !== current && (
            <button type="button" disabled={busy} onClick={() => restore(v)} className="btn-ghost mt-2 h-8 px-3">{t("回退到这版")}</button>
          )}
        </li>
      ))}
    </ul>
    {hasEarlier(versions) && (
      <div className="flex items-center gap-3 px-5 pb-4 text-sm">
        {reading === "failed" && <span role="alert">{t("加载失败")}</span>}
        <button type="button" disabled={reading === "busy"} onClick={() => void more()} className="btn-ghost h-9 px-3">{t(reading === "busy" ? "加载中…" : reading === "failed" ? "重试" : "更早的版本")}</button>
      </div>
    )}
  </>);
}
