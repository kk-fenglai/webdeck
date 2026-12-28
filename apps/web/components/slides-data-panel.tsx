"use client";
import { formatValue, type DeckData, type DeckValue } from "@webdeck/deck";
import { useFmt, useLang, useT } from "@/components/i18n";
import type { T } from "@/lib/i18n/core";
import { sentence, type Message } from "@/lib/i18n/errors";
import { FIELD_LABELS, SPEC_FIELD } from "@/lib/knowledge/cards";
import { sourcePlace } from "@/lib/knowledge/source-place";
import { noAnswer } from "@/lib/no-answer";
import { editText, originalText, parseEditInput, slideValueKeys } from "@/lib/slides/studio";
import { updateValue } from "@/app/(admin)/slides/actions";

const OPS: Record<string, string> = { sum: "合计", diff: "差", product: "乘积", pct_change: "增长率", ratio: "比值", avg: "平均" };

/** Where a value comes from, in words: file · sheet · cell, file · page, card · field · file · page, or the formula. */
function sourceText(v: DeckValue, data: DeckData, files: Record<string, string>, t: T): string {
  const src = v.source;
  if (!src) return t(v.origin === "claude" ? "来自 AI 应用" : "无来源");
  if (src.kind === "derived") {
    const inputs = src.of.map((k) => data.values[k]?.label || k).join("、");
    return `${t("公式")}：${t(OPS[src.op] ?? src.op)}（${inputs}）`;
  }
  if (src.kind === "card") {
    const field = src.field.startsWith(SPEC_FIELD) ? src.field.slice(SPEC_FIELD.length) : t(FIELD_LABELS[src.field] ?? src.field);
    const read = src.file ? [src.file, sourcePlace(t, { file: src.file, page: src.page, sheet: src.sheet })] : [t("手工录入")];
    return [t("知识库"), src.card, field, ...read].filter(Boolean).join(" · ");
  }
  const file = files[src.fileId];
  if (!file) return t("文件已移除");
  const at = src.kind === "cell" ? [sourcePlace(t, { file, sheet: src.sheet }), src.cell] : [sourcePlace(t, { file, page: src.page })];
  return [file, ...at].filter(Boolean).join(" · ");
}

/** A number typed in the panel that the server does not have, and how saving it went. */
export type TypedNumber = { text: string; state: "idle" | "saving" | "error" | "invalid" | "changed"; error?: Message };

/** The selected slide's numbers (the studio's 数据 panel): label, value, source and manual-edit mark. */
export function ReportDataPanel({ deckId, index, slide, data, files, people, canEdit, typed, onTyped, onSaved }: {
  deckId: string;
  index: number;
  slide: string;
  data: DeckData;
  files: Record<string, string>;
  people: Record<string, string>;
  canEdit: boolean;
  /** By key. The studio holds them, so that another slide or another panel in between loses none. */
  typed: Record<string, TypedNumber>;
  onTyped: (key: string, typed: TypedNumber | null) => void;
  onSaved: (data: DeckData) => void;
}) {
  const t = useT();
  const keys = slideValueKeys(slide, data);
  return (
    <section className="px-4 pb-4" aria-label={t("数据")}>
      <div className="pb-2 pt-1 text-sm font-semibold">{t("第 {n} 页的数据", { n: index + 1 })}</div>
      {keys.length === 0 ? (
        <p className="text-sm text-muted">{t("这一页没有引用数字。")}</p>
      ) : (
        <ul className="border-t border-line">
          {keys.map(({ key, via }) => (
            <Row key={`${index}-${key}`} deckId={deckId} k={key} via={via} data={data} files={files} people={people} canEdit={canEdit} typed={typed[key] ?? null} onTyped={(next) => onTyped(key, next)} onSaved={onSaved} />
          ))}
        </ul>
      )}
    </section>
  );
}

function Row({ deckId, k, via, data, files, people, canEdit, typed, onTyped, onSaved }: {
  deckId: string; k: string; via: "text" | "chart" | "formula"; data: DeckData;
  files: Record<string, string>; people: Record<string, string>; canEdit: boolean;
  typed: TypedNumber | null; onTyped: (typed: TypedNumber | null) => void; onSaved: (data: DeckData) => void;
}) {
  const t = useT();
  const { lang } = useLang();
  const { fmtDate } = useFmt();
  const v = data.values[k];
  const draft = typed?.text ?? null, state = typed?.state ?? "idle";
  if (!v) {
    return (
      <li className="border-b border-line py-3 text-sm">
        <div className="break-all">{k}</div>
        <div className="mt-1 text-muted">{t("缺少数据")}</div>
      </li>
    );
  }
  const derived = v.source?.kind === "derived";
  // an answer the AI is writing for somebody else does not take away what is being typed
  const editable = (canEdit || typed !== null) && !derived;
  const save = async (decided = false) => {
    // the number changed elsewhere: leaving the field is no answer to which of the two counts
    if (draft === null || (state === "changed" && !decided)) return;
    if (!draft.trim() || draft.trim() === editText(v)) { onTyped(null); return; }
    const value = parseEditInput(draft, v);
    if (value === null) { onTyped({ text: draft, state: "invalid" }); return; }
    if (value === v.value) { onTyped(null); return; }
    onTyped({ text: draft, state: "saving" });
    try {
      const r = await updateValue(deckId, k, value, v.value);
      if (r.ok) { onSaved(r.value); onTyped(null); }
      else if (r.latest) { onSaved(r.latest); onTyped({ text: draft, state: "changed" }); }
      else onTyped({ text: draft, state: "error", error: r.error });
    } catch (e) {
      onTyped({ text: draft, state: "error", error: noAnswer(e, "save.unknown") });
    }
  };
  return (
    <li className="border-b border-line py-3 text-sm">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-medium">{v.label || k}</span>
        <span className="shrink-0 text-xs text-muted">{t(via === "chart" ? "图表" : via === "formula" ? "公式用到" : "正文")}</span>
      </div>
      <div className="mt-1 flex items-center gap-2">
        {editable ? (
          <input
            aria-label={v.label || k}
            value={draft ?? editText(v)}
            onChange={(e) => onTyped({ text: e.target.value, state: state === "changed" ? state : "idle" })}
            onBlur={() => void save()}
            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") onTyped(null); }}
            disabled={state === "saving"}
            className="h-9 w-full rounded-full border border-line-strong bg-background px-3 text-sm tabular-nums outline-none disabled:opacity-45"
          />
        ) : (
          <span className="flex h-9 w-full items-center rounded-full bg-surface px-3 text-sm tabular-nums" title={derived ? t("算出来的数字只读") : t("只读")}>{formatValue(v) || "—"}</span>
        )}
      </div>
      {typed?.error && <div role="alert" className="mt-1 font-semibold">{sentence(lang, typed.error)}</div>}
      {state === "changed" && (
        <div role="alert" className="mt-1">
          <span className="font-semibold">{t("这个数字刚在别处改成了 {v}，你填的还没有保存。", { v: formatValue(v) })}</span>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="btn-ghost h-8 px-3" onClick={() => void save(true)}>{t("用我填的")}</button>
            <button type="button" className="btn-ghost h-8 px-3" onClick={() => onTyped(null)}>{t("用最新的")}</button>
          </div>
        </div>
      )}
      {state === "invalid" && <div className="mt-1 font-semibold">{t("请输入数字")}</div>}
      <div className="mt-1 text-xs text-muted">{sourceText(v, data, files, t)}</div>
      {v.edited && (
        <div className="mt-1 text-xs">
          <span className="font-semibold">{t("手动修改")} · {t("原值")} {originalText(v)}</span>
          <span className="text-muted"> · {people[v.edited.by] ?? t("未知用户")} · {fmtDate(v.edited.at)}</span>
        </div>
      )}
    </li>
  );
}
