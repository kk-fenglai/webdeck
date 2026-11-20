"use client";
import { useEffect, useState } from "react";
import { useT } from "@/components/i18n";
import { Menu, PublishPanel } from "@/components/report-menus";
import { can } from "@/lib/reports/permissions-core";
import { grantableLevels, LEVEL_NAMES, publishProblem, type InheritedRow } from "@/lib/reports/sharing";
import type { DocDefaults, Level, SpaceSettings } from "@/lib/reports/types";
import { deleteReport, grant, loadShare, revoke, searchCollaborators, setVisibility, type ActionResult, type Principal, type ShareState, type Visibility } from "@/app/(admin)/reports/actions";

export type ReportAccess = { level: Level | null; docDefaults: DocDefaults; space: SpaceSettings | null };

const VISIBILITY: [Visibility, string][] = [["inherit", "继承部门空间"], ["private", "私密"], ["org", "组织内公开"]];

type Result = Principal & { name: string; detail: string };

/**
 * The share dialog (spec 6.9): add people, departments or roles at a level, choose the visibility, see who has
 * access and where it comes from, and the public link. What is enabled follows `can()` only; every action is
 * checked again on the server.
 */
export function ShareDialog({ deckId, access, publication, empty }: {
  deckId: string; access: ReportAccess; publication: { url: string; version: number } | null; empty: boolean;
}) {
  const t = useT();
  return (
    <Menu label={t("共享")} align="right" panelClass="w-[440px] max-h-[80vh] overflow-y-auto">
      {() => <ShareBody deckId={deckId} access={access} publication={publication} empty={empty} />}
    </Menu>
  );
}

function ShareBody({ deckId, access, publication, empty }: { deckId: string; access: ReportAccess; publication: { url: string; version: number } | null; empty: boolean }) {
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
  const remove = async () => {
    if (!window.confirm(t("删除后无法恢复，对外链接也会失效。确定删除这份汇报？"))) return;
    setBusy(true);
    setError(null);
    try {
      const r = await deleteReport(deckId);
      if (!r.ok) setError(r.error);
    } catch { setFailed(true); } finally { setBusy(false); }
  };

  const off = (disabled: boolean) => (disabled ? "border-dashed" : "");
  const label = (r: InheritedRow) => ({
    owner: t("创建人 {name}", { name: r.name }),
    admins: t("公司管理员"),
    lead: t("{name} 负责人", { name: r.name }),
    member: t("{name} 成员", { name: r.name }),
    org: t("组织内所有人"),
  })[r.who];

  return (
    <div className="space-y-5 p-4 text-[13px]">
      <section className="space-y-2">
        <div className="font-semibold">{t("添加协作者")}</div>
        <div className="flex gap-2">
          <input value={query} onChange={(e) => setQuery(e.target.value)} disabled={!canAdd} aria-label={t("搜索人、部门或角色")}
            placeholder={t("搜索人、部门或角色")} className={`h-8 min-w-0 flex-1 border border-black bg-white px-2 ${off(!canAdd)}`} />
          <select value={newLevel} onChange={(e) => setNewLevel(e.target.value as Level)} disabled={!canAdd} aria-label={t("等级")}
            className={`h-8 border border-black bg-white px-1 ${off(!canAdd)}`}>
            {levels.map((l) => <option key={l} value={l}>{t(LEVEL_NAMES[l])}</option>)}
          </select>
        </div>
        {!canAdd && <p>{t("你没有添加协作者的权限。")}</p>}
        {shown.length > 0 && (
          <ul className="border border-black">
            {shown.map((r) => (
              <li key={`${r.kind}:${r.id}`} className="flex items-center justify-between gap-2 border-b border-black px-2 py-1.5 last:border-b-0">
                <span className="min-w-0 truncate">{r.kind === "role" ? t(r.name) : r.name} <span className="text-[12px]">{r.kind === "user" ? r.detail : t(r.detail)}</span></span>
                <button type="button" disabled={busy} className={`h-7 shrink-0 border border-black px-2 ${off(busy)}`}
                  onClick={() => run(() => grant(deckId, { kind: r.kind, id: r.id }, newLevel)).then(() => setQuery(""))}>{t("添加")}</button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2">
        <div className="font-semibold">{t("可见范围")}</div>
        <div className="grid grid-cols-3" role="radiogroup" aria-label={t("可见范围")}>
          {VISIBILITY.map(([v, name]) => {
            const active = state?.visibility === v;
            return (
              <button key={v} type="button" role="radio" aria-checked={active} disabled={!canManage || busy || !state}
                onClick={() => run(() => setVisibility(deckId, v))}
                className={`h-8 border border-black [&+&]:border-l-0 ${active ? "bg-black text-white" : off(!canManage)}`}>{t(name)}</button>
            );
          })}
        </div>
      </section>

      <section className="space-y-2">
        <div className="font-semibold">{t("有权限的人")}</div>
        {!state ? (
          <p>{t(failed ? "加载失败" : "加载中…")}</p>
        ) : (
          <ul className="space-y-1">
            {state.grants.map((g) => (
              <li key={g.id} className="flex items-center justify-between gap-2 border border-black px-2 py-1.5">
                <span className="min-w-0 truncate">{g.kind === "role" ? t(g.name) : g.name}{g.kind === "department" && <span className="text-[12px]"> {t("部门")}</span>}</span>
                <span className="flex shrink-0 items-center gap-1">
                  <select value={g.level} disabled={!canManage || busy} aria-label={t("等级")}
                    onChange={(e) => {
                      const level = e.target.value as Level;
                      // grants are keyed by principal, so this replaces the level
                      run(() => grant(deckId, { kind: g.kind, id: g.principalId }, level));
                    }}
                    className={`h-7 border border-black bg-white px-1 ${off(!canManage)}`}>
                    {(Object.keys(LEVEL_NAMES) as Level[]).map((l) => <option key={l} value={l}>{t(LEVEL_NAMES[l])}</option>)}
                  </select>
                  <button type="button" disabled={!canManage || busy} onClick={() => run(() => revoke(deckId, g.id))}
                    className={`h-7 border border-black px-2 ${off(!canManage || busy)}`}>{t("移除")}</button>
                </span>
              </li>
            ))}
            {state.inherited.map((r, i) => (
              <li key={`i${i}`} className="flex items-center justify-between gap-2 border border-dashed border-black px-2 py-1.5">
                <span className="min-w-0 truncate">{label(r)}{r.from && <span className="text-[12px]"> · {t("继承自 {name}", { name: r.from })}</span>}</span>
                <span className="shrink-0">{t(LEVEL_NAMES[r.level])}</span>
              </li>
            ))}
          </ul>
        )}
        {failed && state && <p className="font-semibold">{t("没有保存，请重试")}</p>}
        {error && <p className="font-semibold">{t(error)}</p>}
      </section>

      {(canShare || canRepublish) && (
        <section className="border-t border-black pt-4">
          <PublishPanel deckId={deckId} publication={publication} empty={empty} canCreate={canShare} canRevoke={canManage} />
        </section>
      )}

      {canManage && (
        <section className="border-t border-black pt-4">
          <button type="button" disabled={busy} onClick={remove} className={`h-8 w-full border border-black ${off(busy)}`}>{t("删除汇报")}</button>
        </section>
      )}
    </div>
  );
}
