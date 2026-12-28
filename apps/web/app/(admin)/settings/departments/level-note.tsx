"use client";
import { useT } from "@/components/i18n";
import { useSaveForm } from "@/components/save-form";
import { levelSays } from "@/lib/slides/sharing";
import type { DocDefaults, Level } from "@/lib/slides/types";

/** What the chosen level may do, by the department's form as it stands, saved or not, and what the company has saved. */
export function LevelNote({ docDefaults }: { docDefaults: DocDefaults }) {
  const t = useT();
  const form = useSaveForm();
  const level = form.value("defaultMemberLevel") as Level, on = (name: string) => form.value(name) === "on";
  const space = { defaultMemberLevel: level, allowExternalShare: on("allowExternalShare"), allowDownload: on("allowDownload"), watermark: on("watermark") };
  return <p className="text-[12px]">{t(levelSays(level, { docDefaults, space }))}</p>;
}
