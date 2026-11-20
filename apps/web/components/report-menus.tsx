"use client";
import { useEffect, useRef, useState } from "react";
import { useFmt, useT } from "@/components/i18n";
import { publishReport } from "@/app/(admin)/reports/actions";

/** A text button that opens a small black-bordered panel below it; closes on outside click or Escape. */
export function Menu({ label, align, children, buttonClass = "h-8 px-3 text-[14px]", panelClass = "w-[320px]", disabled = false }: {
  label: string; align: "left" | "right"; children: (close: () => void) => React.ReactNode;
  buttonClass?: string; panelClass?: string; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div ref={root} className="relative">
      <button type="button" aria-expanded={open} disabled={disabled} onClick={() => setOpen((o) => !o)}
        className={`border border-black ${buttonClass} ${disabled ? "border-dashed" : open ? "bg-black text-white" : ""}`}>{label}</button>
      {open && (
        <div className={`absolute top-full z-20 mt-1 border border-black bg-white text-[13px] ${panelClass} ${align === "right" ? "right-0" : "left-0"}`}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

/** Version history next to the title: one version per chat turn and per publish. */
function Versions({ versions }: { versions: { version: number; note: string; at: string }[] }) {
  const t = useT();
  const { fmtDate } = useFmt();
  return (
    <Menu label={versions.length ? t("第 {n} 版", { n: versions[0].version }) : t("版本")} align="left">
      {() => versions.length === 0 ? (
        <p className="p-3">{t("每轮对话结束会保存一个版本。")}</p>
      ) : (
        <ul className="max-h-[50vh] overflow-y-auto">
          {versions.map((v) => (
            <li key={v.version} className="border-b border-black px-3 py-2 last:border-b-0">
              <div className="flex justify-between gap-2"><span className="font-semibold">{t("第 {n} 版", { n: v.version })}</span><span>{fmtDate(v.at)}</span></div>
              {v.note && <div className="truncate" title={v.note}>{v.note === "publish" ? t("发布") : v.note}</div>}
            </li>
          ))}
        </ul>
      )}
    </Menu>
  );
}

/** Sharing: for now the external short link (publish / republish). Collaborators come with the share dialog. */
function Share({ deckId, canShare, publication, empty }: { deckId: string; canShare: boolean; publication: { url: string; version: number } | null; empty: boolean }) {
  const t = useT();
  const [pub, setPub] = useState(publication);
  const [state, setState] = useState<"idle" | "busy" | "error">("idle");
  const publish = async () => {
    setState("busy");
    try { setPub(await publishReport(deckId)); setState("idle"); } catch { setState("error"); }
  };
  const disabled = !canShare || empty || state === "busy";
  return (
    <Menu label={t("共享")} align="right">
      {() => (
        <div className="space-y-3 p-3">
          <div className="font-semibold">{t("对外链接")}</div>
          {pub ? (
            <p>
              <a href={pub.url} target="_blank" rel="noopener" className="break-all underline">{pub.url}</a>
              <span className="block">{t("线上是第 {n} 版", { n: pub.version })}</span>
            </p>
          ) : (
            <p>{t("还没有发布。发布后任何拿到链接的人都能看。")}</p>
          )}
          {!canShare && <p>{t("只有可管理的人能生成对外链接。")}</p>}
          <button type="button" onClick={publish} disabled={disabled}
            className={`h-8 w-full border border-black ${disabled ? "border-dashed" : "bg-black text-white"}`}>
            {t(state === "busy" ? "发布中…" : pub ? "发布当前内容" : "发布")}
          </button>
          {state === "error" && <p className="font-semibold">{t("发布失败，请重试")}</p>}
        </div>
      )}
    </Menu>
  );
}

export const ReportMenus = { Versions, Share };
