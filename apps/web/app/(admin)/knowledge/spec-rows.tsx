"use client";
import { useState, type ReactNode } from "react";
import { useT } from "@/components/i18n";
import { useSaveForm } from "@/components/save-form";
import { SPEC_FIELD } from "@/lib/knowledge/cards";
import { followSpecs, specFields, typeInSpec } from "@/lib/knowledge/spec-rows";

/** All specs of a card, and an empty row for one more. Each spec is a field of its own, by its name. */
export function SpecRows({ sources }: { sources: Record<string, ReactNode> }) {
  const t = useT();
  const form = useSaveForm();
  const saved = Object.keys(form.base).filter((name) => name.startsWith(SPEC_FIELD)).map((name) => name.slice(SPEC_FIELD.length));
  const value = (name: string) => form.value(SPEC_FIELD + name);
  const read = JSON.stringify(saved.map((name) => [name, form.base[SPEC_FIELD + name]]));
  const [rows, setRows] = useState(() => followSpecs([], saved, value));
  const [seen, setSeen] = useState(read);
  if (read !== seen) {
    setSeen(read);
    setRows(followSpecs(rows, saved, value));
  }

  const change = (key: number, part: { name: string } | { value: string }) => {
    const next = typeInSpec(rows, key, part);
    setRows(next);
    form.set(specFields(rows, next, saved));
  };

  return (
    <div className="grid gap-4 sm:grid-cols-2 sm:gap-2">
      {rows.map((r) => (
        <div key={r.key} className="flex flex-wrap items-center gap-2 text-[14px] sm:flex-nowrap">
          <input value={r.name} onChange={(e) => change(r.key, { name: e.target.value })} placeholder={t("参数名")} aria-label={t("参数名")} className="input sm:!w-[40%]" />
          <input value={r.value} onChange={(e) => change(r.key, { value: e.target.value })} placeholder={t("值")} aria-label={r.name || t("值")} className="input" />
          {r.stored?.name === r.name && sources[r.name]}
        </div>
      ))}
    </div>
  );
}
