"use client";
import { useEffect, useState } from "react";
import { Share2 } from "lucide-react";
import { useT } from "@/components/i18n";
import { PublishPanel } from "@/components/report-menus";
import { Dialog } from "@/components/studio/dialog";
import { can } from "@/lib/reports/permissions-core";
import { grantableLevels, LEVEL_NAMES, publishProblem, type InheritedRow } from "@/lib/reports/sharing";
import type { DocDefaults, Level, SpaceSettings } from "@/lib/reports/types";
import { grant, loadShare, revoke, searchCollaborators, setVisibility, type ActionResult, type Principal, type ShareState, type Visibility } from "@/app/(admin)/reports/actions";

export type ReportAccess = { level: Level | null; docDefaults: DocDefaults; space: SpaceSettings | null };

const VISIBILITY: [Visibility, string][] = [["inherit", "继承部门空间"], ["private", "私密"], ["org", "组织内公开"]];

type Result = Principal & { name: string; detail: string };

/**
 * The share dialog (spec 6.9): add people, departments or roles at a level, choose the visibility, see who has
 * access and where it comes from, and the public link. What is enabled follows `can()` only; every action is
 * checked again on the server. `publication` is null when the deck has no link yet, and undefined when the link lives
 * in its own publish dialog (free pages), so this one leaves it out.
 */
export function ShareDialog({ deckId, access, publication, empty, open, onOpenChange }: {
  deckId: string; access: ReportAccess; publication?: { url: string; version: number } | null; empty: boolean;
  open: boolean; onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  return (
    <>
      <button type="button" onClick={() => onOpenChange(true)} aria-label={t("分享")}
        className="hidden h-9 items-center gap-1.5 rounded-full border border-line-strong bg-background px-3 text-sm font-semibold hover:bg-surface sm:inline-flex">
        <Share2 size={16} />
        <span>{t("分享")}</span>
      </button>
      <Dialog open={open} onClose={() => onOpenChange(false)} title={t("分享")}>
        <ShareBody deckId={deckId} access={access} publication={publication} empty={empty} />
      </Dialog>
    </>
  );
}

function ShareBody({ deckId, access, publication, empty }: { deckId: string; access: ReportAccess; publication?: { url: string; version: number } | null; empty: boolean }) {
  const t = useT();
  const ctx = { docDefaults: access.docDefaults, space: access.space };
  const canAdd = can(access.level, "addCollaborator", ctx);
  const canManage = can(access.level, "manage", ctx);
  const canShare = can(access.level, "shareExternal", ctx);
  // editors may republish to a live link (ruling 9); creating and revoking it stay with 可管理
  const canRepublish = !!publication && publishProblem(access.level, true, ctx) === null;
  const levels = access.level ? grantableLevels(access.level) : [];

  const [state, setState] = useState<ShareState | null>(null);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [newLevel, setNewLevel] = useState<Level>("view");
  const [busy, setBusy] = useState(false);

  useEffect(() => { loadShare(deckId).then(setState, () => setFailed(true)); }, [deckId]);
  useEffect(() => {
    if (!canAdd || !query.trim()) return;
    const timer = setTimeout(() => { searchCollaborators(deckId, query).then(setResults, () => setResults([])); }, 200);
    return () => clearTimeout(timer);
  }, [deckId, query, canAdd]);

  const shown = canAdd && query.trim() ? results : [];

  const run = async (fn: () => Promise<ActionResult<ShareState>>) => {
    setBusy(true);
    setFailed(false);
    setError(null);
    try {
      const r = await fn();
      if (r.ok) setState(r.value); else setError(r.error);
    } catch { setFailed(true); } finally { setBusy(false); }
  };
  const field = "h-9 rounded-full border border-line-strong bg-background px-3 text-sm outline-none disabled:opacity-45";
  const label = (r: InheritedRow) => ({
    owner: t("创建人 {name}", { name: r.name }),
    admins: t("公司管理员"),
    lead: t("{name} 负责人", { name: r.name }),
    member: t("{name} 成员", { name: r.name }),
    org: t("组织内所有人"),
  })[r.who];

  return (
    <div className="space-y-6 px-5 py-4 text-sm">
      <section className="space-y-2">
        <div className="font-semibold">{t("添加协作者")}</div>
        <div className="flex gap-2">
          <input value={query} onChange={(e) => setQuery(e.target.value)} disabled={!canAdd} aria-label={t("搜索人、部门或角色")}
            placeholder={t("搜索人、部门或角色")} className={`${field} min-w-0 flex-1 placeholder:text-placeholder`} />
          <select value={newLevel} onChange={(e) => setNewLevel(e.target.value as Level)} disabled={!canAdd} aria-label={t("等级")} className={field}>
            {levels.map((l) => <option key={l} value={l}>{t(LEVEL_NAMES[l])}</option>)}
          </select>
        </div>
        {!canAdd && <p className="text-muted">{t("你没有添加协作者的权限。")}</p>}
        {shown.length > 0 && (
          <ul className="rounded-2xl border border-line">
            {shown.map((r) => (
              <li key={`${r.kind}:${r.id}`} className="flex items-center justify-between gap-2 border-b border-line py-1.5 pl-4 pr-1.5 last:border-b-0">
                <span className="min-w-0 truncate">{r.kind === "role" ? t(r.name) : r.name} <span className="text-xs text-muted">{r.kind === "user" ? r.detail : t(r.detail)}</span></span>
                <button type="button" disabled={busy} className="btn-ghost h-8 shrink-0 px-3"
                  onClick={() => run(() => grant(deckId, { kind: r.kind, id: r.id }, newLevel)).then(() => setQuery(""))}>{t("添加")}</button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2">
        <div className="font-semibold">{t("可见范围")}</div>
        <div className="lang w-max max-w-full" role="radiogroup" aria-label={t("可见范围")}>
          {VISIBILITY.map(([v, name]) => (
            <button key={v} type="button" role="radio" aria-checked={state?.visibility === v} disabled={!canManage || busy || !state}
              onClick={() => run(() => setVisibility(deckId, v))} className="disabled:cursor-not-allowed">{t(name)}</button>
          ))}
        </div>
      </section>

      <section className="space-y-2">
        <div className="font-semibold">{t("有权限的人")}</div>
        {!state ? (
          <p className="text-muted">{t(failed ? "加载失败" : "加载中…")}</p>
        ) : (
          <ul>
            {state.grants.map((g) => (
              <li key={g.id} className="flex items-center justify-between gap-2 border-b border-line py-2">
                <span className="min-w-0 truncate">{g.kind === "role" ? t(g.name) : g.name}{g.kind === "department" && <span className="text-xs text-muted"> {t("部门")}</span>}</span>
                <span className="flex shrink-0 items-center gap-1">
                  <select value={g.level} disabled={!canManage || busy} aria-label={t("等级")} className={field}
                    onChange={(e) => {
                      const level = e.target.value as Level;
                      // grants are keyed by principal, so this replaces the level
                      run(() => grant(deckId, { kind: g.kind, id: g.principalId }, level));
                    }}>
                    {(Object.keys(LEVEL_NAMES) as Level[]).map((l) => <option key={l} value={l}>{t(LEVEL_NAMES[l])}</option>)}
                  </select>
                  <button type="button" disabled={!canManage || busy} onClick={() => run(() => revoke(deckId, g.id))} className="btn-ghost h-9 px-3">{t("移除")}</button>
                </span>
              </li>
            ))}
            {state.inherited.map((r, i) => (
              <li key={`i${i}`} className="flex items-center justify-between gap-2 border-b border-line py-2 text-muted last:border-b-0">
                <span className="min-w-0 truncate">{label(r)}{r.from && <span className="text-xs"> · {t("继承自 {name}", { name: r.from })}</span>}</span>
                <span className="shrink-0">{t(LEVEL_NAMES[r.level])}</span>
              </li>
            ))}
          </ul>
        )}
        {failed && state && <p className="font-semibold">{t("没有保存，请重试")}</p>}
        {error && <p className="font-semibold">{t(error)}</p>}
      </section>

      {publication !== undefined && (canShare || canRepublish) && (
        <section className="border-t border-line pt-4">
          <PublishPanel deckId={deckId} publication={publication} empty={empty} canCreate={canShare} canRevoke={canManage} />
        </section>
      )}
    </div>
  );
}
