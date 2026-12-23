"use client";
import { useState, type ReactNode } from "react";
import { useT } from "@/components/i18n";
import { useSaveForm } from "@/components/save-form";
import type { Fields } from "@/lib/form-edits";
import { SPEC_FIELD } from "@/lib/knowledge/cards";

type Row = { id: string; name: string; value: string };
const isSpec = (name: string) => name.startsWith(SPEC_FIELD);
const blank = (id: string): Row => ({ id, name: "", value: "" });

/** All specs of a card, and an empty row for one more. Each spec is a field of its own, by its name. */
export function SpecRows({ sources }: { sources: Record<string, ReactNode> }) {
  const t = useT();
  const form = useSaveForm();
  const specs = Object.keys(form.base).filter(isSpec);
  const read = JSON.stringify(specs.map((name) => [name, form.base[name]]));
  const fromForm = (): Row[] => specs.filter((name) => form.value(name) || form.mine(name) === undefined)
    .map((field) => ({ id: field, name: field.slice(SPEC_FIELD.length), value: form.value(field) }));
  const [rows, setRows] = useState<Row[]>(() => [...fromForm(), blank("new")]);
  const [seen, setSeen] = useState(read);
  if (read !== seen) {
    setSeen(read);
    // what was typed here and is not among the card's specs yet stays; a spec nobody touched here goes when the card lost it
    const typed = rows.filter((r) => (r.name.trim() || r.value.trim()) && r.id !== SPEC_FIELD + r.name && !specs.includes(SPEC_FIELD + r.name.trim()));
    setRows([...fromForm(), ...typed.map((r) => ({ ...r, id: `typed-${r.id}` })), blank(`new-${read}`)]);
  }

  const change = (id: string, part: Partial<Row>) => {
    const next = rows.map((r) => (r.id === id ? { ...r, ...part } : r));
    const last = next[next.length - 1];
    setRows(last.name || last.value ? [...next, blank(`new-${Date.now()}`)] : next);
    const fields: Fields = Object.fromEntries([...specs, ...rows.map((r) => SPEC_FIELD + r.name.trim())].map((name) => [name, ""]));
    for (const r of next) {
      const known = Object.hasOwn(form.base, SPEC_FIELD + r.name);
      if (r.name.trim() && (r.value.trim() || known)) fields[SPEC_FIELD + (known ? r.name : r.name.trim())] = r.value;
    }
    form.set(fields);
  };

  return (
    <div className="grid gap-4 sm:grid-cols-2 sm:gap-2">
      {rows.map((r) => (
        <div key={r.id} className="flex flex-wrap items-center gap-2 text-[14px] sm:flex-nowrap">
          <input value={r.name} onChange={(e) => change(r.id, { name: e.target.value })} placeholder={t("参数名")} aria-label={t("参数名")} className="input sm:!w-[40%]" />
          <input value={r.value} onChange={(e) => change(r.id, { value: e.target.value })} placeholder={t("值")} aria-label={r.name || t("值")} className="input" />
          {isSpec(r.id) && sources[r.id.slice(SPEC_FIELD.length)]}
        </div>
      ))}
    </div>
  );
}
