"use server";
import { cookies } from "next/headers";
import { notFound, redirect, unstable_rethrow } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, asc, eq, ilike, inArray, isNull, or } from "drizzle-orm";
import { isThemeSlug, parseTheme, type DeckData } from "@webdeck/deck";
import { db, withTransaction } from "@/lib/db";
import { deckPermissions, deckSources, deckValues, decks, departments, knowledgeFiles, members, publications, users } from "@/lib/db/schema";
import { requireMembership } from "@/lib/tenant";
import { accessFor, loadSpace, requireLevel } from "@/lib/reports/permissions";
import { loadDeckData } from "@/lib/reports/store";
import { applyManualEdit } from "@/lib/reports/studio";
import { periodFor } from "@/lib/reports/period";
import { pageLang } from "@/lib/first-turn";
import { publishDeck, revokePublication } from "@/lib/publish";
import { deleteObject } from "@/lib/storage";
import { shareUrl } from "@/lib/urls";
import type { Action } from "@/lib/reports/permissions-core";
import { grantProblem, inheritedAccess, LEVELS, publishProblem, type InheritedRow } from "@/lib/reports/sharing";
import type { Level } from "@/lib/reports/types";

/** Cookie holding the department last used for a new report (the default on /reports/new). */
const LAST_DEPARTMENT = "report_dept";

/** Result of a share-dialog action: expected failures come back as a message instead of a thrown error. */
export type ActionResult<T> = { ok: true; value: T } | { ok: false; error: string };

/** An expected failure whose message is shown to the employee as is. */
class ActionError extends Error {}

async function attempt<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof ActionError) return { ok: false, error: e.message };
    if (e instanceof Error && e.message === "forbidden") return { ok: false, error: "没有权限" };
    throw e;
  }
}

/** The report in the caller's org, after checking the caller may perform `action` on it. */
async function report(id: string, action: Action) {
  const m = await requireMembership();
  const [deck] = await db.select().from(decks).where(and(eq(decks.id, id), eq(decks.orgId, m.org.id))).limit(1);
  if (!deck || deck.kind !== "report") notFound();
  await requireLevel(m.user.id, m.org.id, deck, action);
  return { m, deck };
}

/** Creates an empty report and remembers its department; expected failures come back as a message, no redirect. */
/**
 * Starts a web page: a deck written by talking to the AI. With a department it is that department's report for
 * `period`; without one it belongs to its author alone until shared.
 */
export async function startReport(input: { departmentId?: string | null; period?: string; title?: string }): Promise<{ id: string } | { error: string }> {
  const m = await requireMembership();
  const given = String(input.title ?? "").trim().slice(0, 120);
  let dept: typeof departments.$inferSelect | undefined;
  let period: string | null = null;
  if (input.departmentId) {
    period = String(input.period ?? "").trim().slice(0, 32);
    [dept] = await db.select().from(departments)
      .where(and(eq(departments.id, String(input.departmentId)), eq(departments.orgId, m.org.id), isNull(departments.archivedAt))).limit(1);
    if (!dept || !period) return { error: "请选择部门并填写时间段" };
  }
  const title = given || (dept ? `${dept.name} ${period} 汇报` : "");
  if (!title) return { error: "请填写工程名称" };
  const [deck] = await db.insert(decks).values({
    orgId: m.org.id, ownerId: m.user.id, kind: "report", departmentId: dept?.id ?? null, period, title,
    lang: dept ? "zh-CN" : pageLang(title), theme: parseTheme(m.org.settings.defaultTheme), markdown: "",
  }).returning();
  if (dept) (await cookies()).set(LAST_DEPARTMENT, dept.id, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax", httpOnly: true });
  revalidatePath("/home");
  return { id: deck.id };
}

/** The departments a new web page can be filed under, each with its current period, and the one used last. */
export async function reportOptions(): Promise<{ departments: { id: string; name: string; period: string }[]; defaultDepartment: string | null }> {
  const m = await requireMembership();
  const rows = await db.select({ id: departments.id, name: departments.name, cadence: departments.cadence }).from(departments)
    .where(and(eq(departments.orgId, m.org.id), isNull(departments.archivedAt))).orderBy(asc(departments.sortOrder), asc(departments.name));
  const now = new Date();
  const last = (await cookies()).get(LAST_DEPARTMENT)?.value;
  return {
    departments: rows.map((d) => ({ id: d.id, name: d.name, period: periodFor(d.cadence, now) })),
    defaultDepartment: rows.some((d) => d.id === last) ? last! : rows[0]?.id ?? null,
  };
}

export async function createReport(formData: FormData) {
  const r = await startReport({
    departmentId: String(formData.get("departmentId") ?? ""),
    period: String(formData.get("period") ?? ""),
    title: String(formData.get("title") ?? ""),
  });
  if ("error" in r) redirect("/reports/new?error=" + encodeURIComponent(r.error));
  redirect(`/reports/${r.id}`);
}

/**
 * A manual edit from the data panel. Saved at once to deck_values (no version; versions are made at the end
 * of each chat turn and on publish). Runs under a row lock so it cannot interleave with saving an AI turn.
 */
export async function updateValue(deckId: string, key: string, value: number | string): Promise<DeckData> {
  const { m } = await report(deckId, "edit");
  if (typeof value === "string" ? !value.trim() || value.length > 200 : !Number.isFinite(value)) throw new Error("数字无效");
  await withTransaction(async (tx) => {
    await tx.select({ id: decks.id }).from(decks).where(eq(decks.id, deckId)).for("update");
    const rows = await tx.select({ key: deckValues.key, data: deckValues.data }).from(deckValues).where(eq(deckValues.deckId, deckId)).for("update");
    const before = Object.fromEntries(rows.map((r) => [r.key, r.data]));
    const after = applyManualEdit(before, key, value, m.user.id, new Date().toISOString());
    for (const [k, v] of Object.entries(after)) {
      if (JSON.stringify(v) === JSON.stringify(before[k])) continue;
      await tx.update(deckValues).set({ data: v }).where(and(eq(deckValues.deckId, deckId), eq(deckValues.key, k)));
    }
    await tx.update(decks).set({ updatedAt: new Date() }).where(eq(decks.id, deckId));
  });
  return loadDeckData(deckId);
}

/**
 * Renames a page and files it under a department (or takes it out of one). Whoever may edit may rename; changing the
 * department or period changes who sees the page, so that needs 可管理.
 */
export async function updateReportInfo(deckId: string, input: { title: string; departmentId: string | null; period: string }): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { m, deck } = await report(deckId, "edit");
    const title = String(input.title ?? "").trim().slice(0, 120);
    if (!title) throw new ActionError("请填写工程名称");
    const departmentId = input.departmentId || null;
    const period = departmentId ? String(input.period ?? "").trim().slice(0, 32) : null;
    if (departmentId !== deck.departmentId || period !== deck.period) {
      await requireLevel(m.user.id, m.org.id, deck, "manage");
      if (departmentId) {
        const [dept] = await db.select({ id: departments.id }).from(departments)
          .where(and(eq(departments.id, departmentId), eq(departments.orgId, m.org.id), isNull(departments.archivedAt))).limit(1);
        if (!dept || !period) throw new ActionError("请选择部门并填写时间段");
      }
    }
    await db.update(decks).set({ title, departmentId, period, updatedAt: new Date() }).where(eq(decks.id, deckId));
    revalidatePath(`/reports/${deckId}`);
    revalidatePath("/home");
    return null;
  });
}

/**
 * Saves text edited in place in the studio. It makes no version: versions are cut by AI turns and by publishing,
 * and both read the Markdown saved here.
 */
export async function saveReportText(deckId: string, markdown: string): Promise<ActionResult<null>> {
  return attempt(async () => {
    await report(deckId, "edit");
    if (!markdown.trim() || markdown.length > 400_000) throw new ActionError("内容无效");
    await db.update(decks).set({ markdown, updatedAt: new Date() }).where(eq(decks.id, deckId));
    return null;
  });
}

/** Theme switch from the studio's theme tag. Takes effect in the preview at once and in the next version. */
export async function setReportTheme(deckId: string, theme: string): Promise<void> {
  await report(deckId, "edit");
  if (!isThemeSlug(theme)) throw new Error("主题不存在");
  await db.update(decks).set({ theme, updatedAt: new Date() }).where(eq(decks.id, deckId));
  revalidatePath(`/reports/${deckId}`);
}

/** Marks the report as submitted (only submitted reports are read by later boss Q&A). */
export async function submitReport(deckId: string): Promise<void> {
  await report(deckId, "edit");
  await db.update(decks).set({ submittedAt: new Date(), updatedAt: new Date() }).where(eq(decks.id, deckId));
  revalidatePath(`/reports/${deckId}`);
  revalidatePath("/home");
}

/**
 * Publishes the current report (Markdown and numbers) to its short link; returns the link. Creating the link
 * needs 可管理; an editor may publish a new version to a link that is already live (spec §8, ruling 9).
 * Runs with the deck row locked and re-read, so it cannot interleave with saving an AI turn.
 */
export async function publishReport(deckId: string): Promise<ActionResult<{ url: string; version: number }>> {
  return attempt(async () => {
    const { m, deck } = await report(deckId, "edit");
    const access = await accessFor(m.user.id, m.org.id, deck);
    const pub = await withTransaction(async (tx) => {
      const [fresh] = await tx.select().from(decks).where(eq(decks.id, deckId)).for("update");
      if (!fresh) throw new ActionError("汇报不存在");
      if (!fresh.markdown.trim()) throw new ActionError("还没有内容");
      const [link] = await tx.select({ revokedAt: publications.revokedAt }).from(publications).where(eq(publications.deckId, deckId)).limit(1);
      const problem = publishProblem(access.level, !!link && !link.revokedAt, access);
      if (problem) throw new ActionError(problem);
      return publishDeck(fresh, m.org, m.user.id, {}, tx);
    });
    revalidatePath(`/reports/${deckId}`);
    return { url: shareUrl(pub.slug), version: pub.version };
  });
}

/** Turns the public link off (可管理 only). Publishing again later needs 可管理 too. */
export async function revokeReportLink(deckId: string): Promise<ActionResult<null>> {
  return attempt(async () => {
    await report(deckId, "manage");
    await revokePublication(deckId);
    revalidatePath(`/reports/${deckId}`);
    return null;
  });
}

/**
 * Deletes the report (可管理 only). Versions, values, charts, messages, permissions and the publication go
 * with it (foreign-key cascade, as for proposals); report files no other deck uses are removed too.
 */
export async function deleteReport(deckId: string): Promise<ActionResult<null>> {
  const result = await attempt(async () => {
    const { m } = await report(deckId, "manage");
    const files = await db.select({ id: knowledgeFiles.id, storageKey: knowledgeFiles.storageKey }).from(deckSources)
      .innerJoin(knowledgeFiles, eq(knowledgeFiles.id, deckSources.fileId))
      .where(and(eq(deckSources.deckId, deckId), eq(knowledgeFiles.purpose, "report")));
    // DB deletes are atomic; storage objects go after commit, best effort (an orphaned object is not a failed delete).
    const orphaned = await withTransaction(async (tx) => {
      await tx.delete(decks).where(and(eq(decks.id, deckId), eq(decks.orgId, m.org.id)));
      const keys: string[] = [];
      for (const f of files) {
        const [stillUsed] = await tx.select({ deckId: deckSources.deckId }).from(deckSources).where(eq(deckSources.fileId, f.id)).limit(1);
        if (stillUsed) continue;
        await tx.delete(knowledgeFiles).where(eq(knowledgeFiles.id, f.id));
        if (f.storageKey) keys.push(f.storageKey);
      }
      return keys;
    });
    for (const key of orphaned) {
      try {
        await deleteObject(key);
      } catch (e) {
        console.error("deleteReport: could not delete storage object", key, e);
      }
    }
    return null;
  });
  if (result.ok) {
    revalidatePath("/home");
    redirect("/reports");
  }
  return result;
}

// ---------- Sharing (spec 6.9) ----------

export type Principal = { kind: "user" | "department" | "role"; id: string };
export type Visibility = "inherit" | "private" | "org";
export type ShareState = {
  visibility: Visibility;
  grants: { id: string; kind: Principal["kind"]; principalId: string; name: string; level: Level }[];
  inherited: InheritedRow[];
};

const ROLE_NAMES: Record<"admin" | "rep", string> = { admin: "角色：管理员", rep: "角色：成员" };

/** Collaborators and inherited access of a report, for the share dialog. */
export async function loadShare(deckId: string): Promise<ShareState> {
  const { m, deck } = await report(deckId, "view");
  return shareState(m.org.id, deck);
}

async function shareState(orgId: string, deck: typeof decks.$inferSelect): Promise<ShareState> {
  const [rows, [owner], [dept], space] = await Promise.all([
    db.select().from(deckPermissions).where(eq(deckPermissions.deckId, deck.id)),
    db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, deck.ownerId)).limit(1),
    deck.departmentId ? db.select({ name: departments.name }).from(departments).where(eq(departments.id, deck.departmentId)).limit(1) : Promise.resolve([]),
    loadSpace(deck.departmentId),
  ]);
  const userIds = rows.filter((r) => r.principalKind === "user").map((r) => r.principalId);
  const deptIds = rows.filter((r) => r.principalKind === "department").map((r) => r.principalId);
  const [people, depts] = await Promise.all([
    userIds.length ? db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, userIds)) : [],
    deptIds.length ? db.select({ id: departments.id, name: departments.name }).from(departments).where(and(eq(departments.orgId, orgId), inArray(departments.id, deptIds))) : [],
  ]);
  const names: Record<string, string> = {
    ...Object.fromEntries(people.map((u) => [`user:${u.id}`, u.name || u.email || ""])),
    ...Object.fromEntries(depts.map((d) => [`department:${d.id}`, d.name])),
    "role:admin": ROLE_NAMES.admin, "role:rep": ROLE_NAMES.rep,
  };
  return {
    visibility: deck.visibility,
    grants: rows.map((r) => ({ id: r.id, kind: r.principalKind, principalId: r.principalId, name: names[`${r.principalKind}:${r.principalId}`] ?? "—", level: r.level })),
    inherited: inheritedAccess({ visibility: deck.visibility, department: dept?.name ?? null, space, owner: owner?.name || owner?.email || "" }),
  };
}

/** People, departments and roles of the caller's org matching the query (collaborators are internal only). */
export async function searchCollaborators(deckId: string, query: string): Promise<(Principal & { name: string; detail: string })[]> {
  const { m } = await report(deckId, "addCollaborator");
  const q = query.trim().slice(0, 50);
  const like = `%${q.replace(/[\\%_]/g, (c) => "\\" + c)}%`;
  const [people, depts] = await Promise.all([
    db.select({ id: users.id, name: users.name, email: users.email }).from(members).innerJoin(users, eq(users.id, members.userId))
      .where(and(eq(members.orgId, m.org.id), q ? or(ilike(users.name, like), ilike(users.email, like)) : undefined)).orderBy(asc(users.email)).limit(8),
    db.select({ id: departments.id, name: departments.name }).from(departments)
      .where(and(eq(departments.orgId, m.org.id), isNull(departments.archivedAt), q ? ilike(departments.name, like) : undefined)).orderBy(asc(departments.sortOrder), asc(departments.name)).limit(8),
  ]);
  const roles = (["admin", "rep"] as const).filter((r) => !q || ROLE_NAMES[r].includes(q));
  return [
    ...people.map((u) => ({ kind: "user" as const, id: u.id, name: u.name || u.email || "", detail: u.email ?? "" })),
    ...depts.map((d) => ({ kind: "department" as const, id: d.id, name: d.name, detail: "部门" })),
    ...roles.map((r) => ({ kind: "role" as const, id: r, name: ROLE_NAMES[r], detail: "角色" })),
  ];
}

/** True when the principal belongs to the org (users: members; departments: the org's; roles: admin / rep). */
async function inOrg(orgId: string, p: Principal): Promise<boolean> {
  if (p.kind === "role") return p.id === "admin" || p.id === "rep";
  if (p.kind === "user") return (await db.select({ id: members.id }).from(members).where(and(eq(members.orgId, orgId), eq(members.userId, p.id))).limit(1)).length > 0;
  if (p.kind === "department") return (await db.select({ id: departments.id }).from(departments).where(and(eq(departments.orgId, orgId), eq(departments.id, p.id))).limit(1)).length > 0;
  return false;
}

/** Adds a collaborator, or replaces the level of an existing grant for the same principal. */
export async function grant(deckId: string, principal: Principal, level: Level): Promise<ActionResult<ShareState>> {
  return attempt(async () => {
    const { m, deck } = await report(deckId, "addCollaborator");
    if (!LEVELS.includes(level) || !(await inOrg(m.org.id, principal))) throw new ActionError("协作者无效");
    const access = await accessFor(m.user.id, m.org.id, deck);
    const [existing] = await db.select({ id: deckPermissions.id }).from(deckPermissions)
      .where(and(eq(deckPermissions.deckId, deckId), eq(deckPermissions.principalKind, principal.kind), eq(deckPermissions.principalId, principal.id))).limit(1);
    const problem = grantProblem(access.level, level, !!existing, access);
    if (problem) throw new ActionError(problem);
    await db.insert(deckPermissions).values({ deckId, principalKind: principal.kind, principalId: principal.id, level })
      .onConflictDoUpdate({ target: [deckPermissions.deckId, deckPermissions.principalKind, deckPermissions.principalId], set: { level } });
    revalidatePath("/home");
    return shareState(m.org.id, deck);
  });
}

/** Removes a collaborator (manage only). */
export async function revoke(deckId: string, permissionId: string): Promise<ActionResult<ShareState>> {
  return attempt(async () => {
    const { m, deck } = await report(deckId, "manage");
    await db.delete(deckPermissions).where(and(eq(deckPermissions.id, permissionId), eq(deckPermissions.deckId, deckId)));
    revalidatePath("/home");
    return shareState(m.org.id, deck);
  });
}

/** Inherit the department space, private (own collaborators only), or visible to the whole org (manage only). */
export async function setVisibility(deckId: string, visibility: Visibility): Promise<ActionResult<ShareState>> {
  return attempt(async () => {
    const { m, deck } = await report(deckId, "manage");
    if (!["inherit", "private", "org"].includes(visibility)) throw new ActionError("可见范围无效");
    await db.update(decks).set({ visibility, updatedAt: new Date() }).where(eq(decks.id, deckId));
    revalidatePath("/home");
    return shareState(m.org.id, { ...deck, visibility });
  });
}
