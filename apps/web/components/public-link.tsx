"use client";
import { CopyButton } from "@/components/client";
import { useT } from "@/components/i18n";

/** The link customers open, with its copy button: the same in the publish window and the share window. */
export function PublicLink({ url }: { url: string }) {
  const t = useT();
  return (
    <div>
      <div className="label mb-2">{t("短链接")}</div>
      <a href={url} target="_blank" rel="noopener" className="link block break-all rounded-2xl bg-surface px-4 py-2 text-sm tabular-nums">{url}</a>
      <CopyButton text={url} label="复制链接" className="btn-ghost mt-3 h-9 px-4" />
    </div>
  );
}
