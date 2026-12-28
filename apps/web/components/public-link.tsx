"use client";
import type { ReactNode } from "react";
import { CopyButton } from "@/components/client";
import { useT } from "@/components/i18n";

/** The link customers open, with its copy button: the same in the publish window and the share window. `children`: more to do with it. */
export function PublicLink({ url, children }: { url: string; children?: ReactNode }) {
  const t = useT();
  return (
    <div>
      <div className="label mb-2">{t("短链接")}</div>
      <div className="break-all rounded-2xl bg-surface px-4 py-2 text-sm tabular-nums">{url}</div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <CopyButton text={url} label="复制链接" className="btn-ghost h-9 px-4" />
        {children}
      </div>
    </div>
  );
}
