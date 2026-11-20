"use client";
import { useState } from "react";
import { formatValue, type DeckData, type DeckValue } from "@webdeck/deck";
import { useFmt, useT } from "@/components/i18n";
import type { T } from "@/lib/i18n/core";
import { editText, originalText, parseEditInput, slideValueKeys } from "@/lib/reports/studio";
import { updateValue } from "@/app/(admin)/reports/actions";

const OPS: Record<string, string> = { sum: "合计", diff: "差", pct_change: "增长率", ratio: "比值", avg: "平均" };

/** Where a value comes from, in words: file · sheet · cell, file · page, or the formula. */
function sourceText(v: DeckValue, data: DeckData, files: Record<string, string>, t: T): string {
  const src = v.source;
  if (!src) return t("无来源");
  if (src.kind === "derived") {
    const inputs = src.of.map((k) => data.values[k]?.label || k).join("、");
    return `${t("公式")}：${t(OPS[src.op] ?? src.op)}（${inputs}）`;
  }
  const file = files[src.fileId];
  if (!file) return t("文件已删除");
  return src.kind === "cell" ? `${file} · ${src.sheet} · ${src.cell}` : `${file} · ${t("第 {n} 页", { n: src.page })}`;
}

/** The selected slide's numbers, like a small spreadsheet: label, value, source and manual-edit mark. */
export function ReportDataPanel({ deckId, index, slide, data, files, people, canEdit, onSaved, onClose }: {
  deckId: string;
  index: number;
  slide: string;
  data: DeckData;
  files: Record<string, string>;
  people: Record<string, string>;
  canEdit: boolean;
  onSaved: (data: DeckData) => void;
  onClose: () => void;
}) {
  const t = useT();
  const keys = slideValueKeys(slide, data);
  return (
    <aside className="flex w-[380px] shrink-0 flex-col border-l border-black" aria-label={t("数据")}>
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-black px-4">
        <span className="text-[14px] font-semibold">{t("第 {n} 页的数据", { n: index + 1 })}</span>
        <button type="button" aria-label={t("关闭")} className="px-1" onClick={onClose}>✕</button>
      </div>
      <div className="flex-1 overflow-y-auto">
        {keys.length === 0 ? (
          <p className="px-4 py-4 text-[14px]">{t("这一页没有引用数字。")}</p>
        ) : (
          <ul>
            {keys.map(({ key, via }) => (
              <Row key={`${index}-${key}`} deckId={deckId} k={key} via={via} data={data} files={files} people={people} canEdit={canEdit} onSaved={onSaved} />
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}

function Row({ deckId, k, via, data, files, people, canEdit, onSaved }: {
  deckId: string; k: string; via: "text" | "chart" | "formula"; data: DeckData;
  files: Record<string, string>; people: Record<string, string>; canEdit: boolean; onSaved: (data: DeckData) => void;
}) {
  const t = useT();
  const { fmtDate } = useFmt();
  const v = data.values[k];
  const [draft, setDraft] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "saving" | "error" | "invalid">("idle");
  if (!v) {
    return (
      <li className="border-b border-black px-4 py-3 text-[13px]">
        <div className="font-mono">{k}</div>
        <div className="mt-1 border border-dashed border-black px-2 py-1">{t("缺少数据")}</div>
      </li>
    );
  }
  const derived = v.source?.kind === "derived";
  const editable = canEdit && !derived;
  const save = async () => {
    if (draft === null) return;
    if (!draft.trim() || draft.trim() === editText(v)) { setDraft(null); setState("idle"); return; }
    const value = parseEditInput(draft, v);
    if (value === null) { setState("invalid"); return; }
    if (value === v.value) { setDraft(null); setState("idle"); return; }
    setState("saving");
    try {
      onSaved(await updateValue(deckId, k, value));
      setDraft(null);
      setState("idle");
    } catch {
      setState("error");
    }
  };
  return (
    <li className="border-b border-black px-4 py-3 text-[13px]">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-semibold">{v.label || k}</span>
        <span className="text-[11px]">{t(via === "chart" ? "图表" : via === "formula" ? "公式用到" : "正文")}</span>
      </div>
      <div className="mt-1 flex items-center gap-2">
        {editable ? (
          <input
            aria-label={v.label || k}
            value={draft ?? editText(v)}
            onChange={(e) => { setDraft(e.target.value); setState("idle"); }}
            onBlur={save}
            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { setDraft(null); setState("idle"); } }}
            disabled={state === "saving"}
            className={`h-8 w-full border border-black bg-white px-2 font-mono text-[14px] ${state === "saving" ? "border-dashed" : ""}`}
          />
        ) : (
          <span className="flex h-8 w-full items-center border border-dashed border-black px-2 font-mono text-[14px]" title={derived ? t("算出来的数字只读") : t("只读")}>{formatValue(v) || "—"}</span>
        )}
      </div>
      {state === "error" && <div className="mt-1 font-semibold">{t("没有保存，请重试")}</div>}
      {state === "invalid" && <div className="mt-1 font-semibold">{t("请输入数字")}</div>}
      <div className="mt-1">{sourceText(v, data, files, t)}</div>
      {v.edited && (
        <div className="mt-1 inline-block bg-black px-1.5 py-0.5 text-white">
          {t("手动修改")} · {people[v.edited.by] ?? t("未知用户")} · {fmtDate(v.edited.at)} · {t("原值")} {originalText(v)}
        </div>
      )}
    </li>
  );
}
