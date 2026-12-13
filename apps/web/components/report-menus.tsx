"use client";
import { useState } from "react";
import { useFmt, useT } from "@/components/i18n";
import { publishReport, revokeReportLink } from "@/app/(admin)/reports/actions";
import { CopyButton } from "@/components/client";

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

/**
 * The external short link. Creating it (`canCreate`) and revoking it (`canRevoke`) need 可管理; an editor
 * sees the panel only while a link is live and may publish the current content to it.
 */
export function PublishPanel({ deckId, publication, empty, canCreate, canRevoke }: {
  deckId: string; publication: { url: string; version: number } | null; empty: boolean; canCreate: boolean; canRevoke: boolean;
}) {
  const t = useT();
  const [pub, setPub] = useState(publication);
  const [state, setState] = useState<"idle" | "busy">("idle");
  const [error, setError] = useState<string | null>(null);
  const act = async <T,>(fn: () => Promise<{ ok: true; value: T } | { ok: false; error: string }>, done: (v: T) => void, failure: string) => {
    setState("busy");
    setError(null);
    try {
      const r = await fn();
      if (r.ok) done(r.value); else setError(r.error);
    } catch { setError(failure); } finally { setState("idle"); }
  };
  const publish = () => act(() => publishReport(deckId), setPub, "发布失败，请重试");
  const revoke = () => {
    if (!window.confirm(t("撤销后，拿到链接的人将无法再打开。确定撤销？"))) return;
    act(() => revokeReportLink(deckId), () => setPub(null), "撤销失败，请重试");
  };
  const canPublish = pub ? true : canCreate;
  const disabled = empty || state === "busy" || !canPublish;
  return (
    <div className="space-y-3">
      <div className="font-semibold">{t("对外链接")}</div>
      {pub ? (
        <p>
          <a href={pub.url} target="_blank" rel="noopener" className="link break-all">{pub.url}</a>
          <span className="block text-muted">{t("线上是第 {n} 版", { n: pub.version })}</span>
        </p>
      ) : (
        <p className="text-muted">{t(canCreate ? "还没有发布。发布后任何拿到链接的人都能看。" : "只有可管理的人能生成对外链接。")}</p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={publish} disabled={disabled} className="btn-primary h-9 px-4">
          {t(state === "busy" ? "发布中…" : pub ? "发布当前内容" : "发布")}
        </button>
        {pub && <CopyButton text={pub.url} label={t("复制链接")} className="btn-ghost h-9 px-4" />}
        {pub && canRevoke && (
          <button type="button" onClick={revoke} disabled={state === "busy"} className="btn-ghost h-9 px-4">{t("撤销公开链接")}</button>
        )}
      </div>
      {error && <p className="font-semibold">{t(error)}</p>}
    </div>
  );
}
