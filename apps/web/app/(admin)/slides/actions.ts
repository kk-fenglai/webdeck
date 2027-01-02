"use server";
import { cookies } from "next/headers";
import { notFound, redirect, unstable_rethrow } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, asc, desc, eq, ilike, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { isThemeSlug, parseTheme, type DeckData } from "@webdeck/deck";
import { addDeck } from "@/lib/account-limits";
import { whyNotStart } from "@/lib/charging";
import { db, withTransaction } from "@/lib/db";
import { deckPermissions, deckTranslations, deckValues, deckVersions, decks, departments, members, users } from "@/lib/db/schema";
import { memberOfSpace, requireProject, requireSpace, type Membership } from "@/lib/tenant";
import { accessFor, loadSpace, requireLevel } from "@/lib/slides/permissions";
import { loadDeckData, restoreVersion } from "@/lib/slides/store";
import type { VersionRow } from "@/lib/slides/version-list";
import { listVersions } from "@/lib/slides/versions";
import { isTranslationOf, SOURCE_KEPT } from "@/lib/slides/translations";
import { markOf, writeDraft } from "@/lib/slides/draft";
import { applyManualEdit } from "@/lib/slides/studio";
import { followOwnTitle } from "@/lib/project-name";
import { recordEdit } from "@/lib/project-activity";
import { periodFor } from "@/lib/slides/period";
import { contentLang, slidesText } from "@/lib/content-lang";
import { coverTitle, pageLang } from "@/lib/first-turn";
import { keepVersion, pushLanguages, revokePublication } from "@/lib/publish";
import { acquireLock, busyMessage, lockHolderName, lockState, releaseLock } from "@/lib/pages/lock";
import { translateMarkdown } from "@/lib/ai/translate";
import { untranslatedQuery, type Untranslated } from "@/lib/slides/untranslated";
import { aiConfigured, describeAiError } from "@/lib/ai/client";
import { publishFromForm, saveLinkFromForm } from "@/lib/slides/publish-form";
import { saveInfo } from "@/lib/slides/info-form";
import type { Edits, FormSaved } from "@/lib/form-edits";
import { slidesInfoFields } from "@/lib/form-fields";
import { answerForm } from "@/lib/save-form";
import { deleteSpaceDeck } from "@/lib/slides/delete";
import { reportDefaults } from "@/lib/slides/new-report";
import { getLang, today } from "@/lib/i18n/server";
import { CommitUnknown, notSaved, UserError } from "@/lib/errors";
import { deadline, TURN_BUDGET_MS } from "@/lib/time-budget";
import type { Action } from "@/lib/slides/permissions-core";
import { grantProblem, inheritedAccess, LEVELS, type InheritedRow } from "@/lib/slides/sharing";
import type { Level } from "@/lib/slides/types";
import { errorQuery, msg, SITE_PROBLEM, type Message } from "@/lib/i18n/errors";

/** Cookie holding the department last used for new slides (the default on /slides/new). */
const LAST_DEPARTMENT = "report_dept";

/** Result of a share-dialog action: expected failures come back as a reason instead of a thrown error. */
export type ActionResult<T> = { ok: true; value: T } | { ok: false; error: Message };

async function attempt<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof UserError) return { ok: false, error: e.said };
    if (e instanceof Error && e.message === "forbidden") return { ok: false, error: msg("forbidden") };
    throw e;
  }
}

/** The deck whose kind `accepts`, with the caller in the org it belongs to, after checking the caller may perform `action` on it. */
async function spaceDeck(id: string, action: Action, accepts: (kind: string) => boolean) {
  const m = await requireProject(id);
  if (!m || !accepts(m.deck.kind)) notFound();
  const { deck } = m;
  await requireLevel(m.user.id, m.org.id, deck, action);
  return { m, deck };
}

/** The slides, after checking the caller may perform `action` on them. */
const slides = (id: string, action: Action) => spaceDeck(id, action, (kind) => kind === "slides");
/** Sharing works the same for every kind (slides and free pages). */
const shared = (id: string, action: Action) => spaceDeck(id, action, () => true);

/** Creates an empty report and remembers its department; expected failures come back as a message, no redirect. */
/**
 * Starts a web page: a deck written by talking to the AI. With a department it is that department's report for
 * `period`, in the author's interface language; without one it belongs to its author alone until shared.
 * `auto`: nobody chose the title. With `aiWrites` the AI is about to write it, and nothing is made when the balance is
 * too low for that.
 */
export async function startReport(space: string, input: { departmentId?: string | null; period?: string; title?: string; auto?: boolean; theme?: string; aiWrites?: boolean }): Promise<{ id: string } | { error: Message }> {
  const m = await requireSpace(space);
  const given = String(input.title ?? "").trim().slice(0, 120);
  let dept: typeof departments.$inferSelect | undefined;
  let period: string | null = null;
  let report: ReturnType<typeof reportDefaults> | undefined;
  if (input.departmentId) {
    period = String(input.period ?? "").trim().slice(0, 32);
    [dept] = await db.select().from(departments)
      .where(and(eq(departments.id, String(input.departmentId)), eq(departments.orgId, m.org.id), isNull(departments.archivedAt))).limit(1);
    if (!dept || !period) return { error: msg("department.period") };
    report = reportDefaults(await getLang(), dept.name, period);
  }
  const title = given || report?.title;
  if (!title) return { error: msg("project.name") };
  const low = input.aiWrites ? await whyNotStart(m.user.id, false) : null;
  if (low) return { error: low };
  const made = await attempt(() => withTransaction((tx) => addDeck(tx, {
    orgId: m.org.id, ownerId: m.user.id, kind: "slides", departmentId: dept?.id ?? null, period, title,
    lang: report?.lang ?? pageLang(title), theme: parseTheme(input.theme, m.org.settings.defaultTheme), markdown: "",
  }, { auto: input.auto === true })).catch(notSaved(msg("project.create"))));
  if (!made.ok) return { error: made.error };
  await recordEdit(m.user.id, made.value.id);
  if (dept) (await cookies()).set(LAST_DEPARTMENT, dept.id, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax", httpOnly: true });
  revalidatePath("/home");
  return { id: made.value.id };
}

/** The departments of a space that a project can be filed under, each with its current period, and the one used last. */
export async function reportOptions(space: string): Promise<{ departments: { id: string; name: string; period: string }[]; defaultDepartment: string | null }> {
  const m = await memberOfSpace(space);
  if (!m) return { departments: [], defaultDepartment: null };
  const rows = await db.select({ id: departments.id, name: departments.name, cadence: departments.cadence }).from(departments)
    .where(and(eq(departments.orgId, m.org.id), isNull(departments.archivedAt))).orderBy(asc(departments.sortOrder), asc(departments.name));
  const now = new Date(await today());
  const last = (await cookies()).get(LAST_DEPARTMENT)?.value;
  return {
    departments: rows.map((d) => ({ id: d.id, name: d.name, period: periodFor(d.cadence, now) })),
    defaultDepartment: rows.some((d) => d.id === last) ? last! : rows[0]?.id ?? null,
  };
}

export async function createReport(space: string, formData: FormData) {
  const r = await startReport(space, {
    departmentId: String(formData.get("departmentId") ?? ""),
    period: String(formData.get("period") ?? ""),
    title: String(formData.get("title") ?? ""),
  });
  if ("error" in r) redirect(`/slides/new?${errorQuery(r.error)}`);
  redirect(`/slides/${r.id}`);
}

/**
 * A manual edit from the data panel. Saved at once to deck_values (no version; versions are made at the end
 * of each chat turn and on publish). Runs under a row lock so it cannot interleave with saving an AI turn. `was` is the
 * number the person typed over: when it is another by now, nothing is saved and `latest` shows it.
 * The numbers that come back are read before the commit: a read that fails after it would hide that they are saved.
 */
export async function updateValue(deckId: string, key: string, value: number | string, was: number | string): Promise<{ ok: true; value: DeckData } | { ok: false; error: Message; latest?: DeckData }> {
  const { m } = await slides(deckId, "edit");
  if (was === undefined) throw new Error("页面太旧，没有带上原来的数字");
  if (typeof value === "string" ? !value.trim() || value.length > 200 : !Number.isFinite(value)) throw new Error("数字无效");
  const done = await attempt(() => withTransaction(async (tx) => {
    const now = async (saved: boolean) => ({ saved, data: await loadDeckData(deckId, tx) });
    await tx.select({ id: decks.id }).from(decks).where(eq(decks.id, deckId)).for("update");
    const rows = await tx.select({ key: deckValues.key, data: deckValues.data }).from(deckValues).where(eq(deckValues.deckId, deckId)).for("update");
    const before = Object.fromEntries(rows.map((r) => [r.key, r.data]));
    // a save whose answer got lost is sent again
    if (before[key]?.value === value) return now(true);
    if (before[key] && before[key].value !== was) return now(false);
    const after = applyManualEdit(before, key, value, m.user.id, new Date().toISOString());
    for (const [k, v] of Object.entries(after)) {
      if (JSON.stringify(v) === JSON.stringify(before[k])) continue;
      await tx.update(deckValues).set({ data: v }).where(and(eq(deckValues.deckId, deckId), eq(deckValues.key, k)));
    }
    await tx.update(decks).set({ updatedAt: new Date() }).where(eq(decks.id, deckId));
    return now(true);
  }).catch(notSaved(msg("save.failed"))));
  if (!done.ok) return done;
  const { saved, data } = done.value;
  if (saved) await recordEdit(m.user.id, deckId);
  return saved ? { ok: true, value: data } : { ok: false, error: msg("value.changed"), latest: data };
}

/**
 * Renames the slides, sets who they are for, and files them under a department (or takes them out of one). Whoever may
 * edit may rename; changing the department or period changes who sees them, so that needs 可管理.
 */
export async function updateReportInfo(deckId: string, edits: Edits): Promise<FormSaved> {
  return answerForm(async () => {
    const { m, deck } = await slides(deckId, "edit");
    return saveInfo(m, deck, edits, slidesInfoFields);
  });
}

/** A draft as the server has it, `mark` standing for its Markdown. */
export type SavedDraft = { markdown: string; mark: string; changedAt: string };
/** `latest` comes with a refusal because the draft is another one by now; `busy` with one because an AI turn holds it. */
export type TextSaved = { ok: true; value: SavedDraft } | { ok: false; error: Message; latest?: SavedDraft; busy?: boolean };

/** Nothing is a text too: undo goes back to slides nobody had written yet. */
const invalidText = (markdown: string) => markdown.length > 400_000;

/**
 * Saves text edited in the studio over the draft `base` marks, and over no other: a draft changed meanwhile comes back
 * for the studio to put the changes together. It makes no version: versions are cut by AI turns and by publishing, and
 * both read the Markdown saved here. With `keepReplaced`, for someone who decided to replace what another person wrote,
 * the draft it replaces becomes a version first.
 */
export async function saveReportText(deckId: string, markdown: string, base: string, { keepReplaced = false } = {}): Promise<TextSaved> {
  const done = await attempt(async (): Promise<TextSaved> => {
    const { m, deck } = await slides(deckId, "edit");
    if (invalidText(markdown)) throw new UserError(msg("content.invalid"));
    // a page of an earlier release sends none
    if (typeof base !== "string") throw new UserError(msg("slides.outdated"));
    const changedAt = new Date();
    const set = { markdown, lang: contentLang(slidesText(markdown), deck.lang), updatedAt: changedAt };
    // on Neon every transaction opens a connection, and most of what is typed leaves the cover as it is
    const newCover = coverTitle(markdown) !== coverTitle(deck.markdown);
    const written = !keepReplaced && !newCover ? await writeDraft(db, deckId, base, set, { unlessHeld: true }) : await withTransaction(async (tx) => {
      const [fresh] = await tx.select().from(decks).where(eq(decks.id, deckId)).for("update");
      if (!fresh || !(await writeDraft(tx, deckId, base, set, { unlessHeld: true }))) return false;
      if (newCover) await followOwnTitle(tx, fresh, coverTitle(markdown));
      if (keepReplaced && fresh.markdown.trim()) await keepVersion(fresh, m.org, fresh.markdown, m.user.id, "kept:theirs", await loadDeckData(deckId, tx), tx);
      return true;
    }).catch(notSaved(msg("project.info"), keepReplaced ? msg("save.unknown") : msg("form.unanswered")));
    if (written) {
      await recordEdit(m.user.id, deckId);
      return { ok: true, value: { markdown, mark: markOf(markdown), changedAt: changedAt.toISOString() } };
    }

    const [now] = await db.select().from(decks).where(eq(decks.id, deckId)).limit(1);
    if (!now) throw new UserError(msg("slides.missing"));
    const latest = { markdown: now.markdown, mark: markOf(now.markdown), changedAt: now.updatedAt.toISOString() };
    // an earlier try did arrive and only its answer was lost
    if (now.markdown === markdown) return { ok: true, value: latest };
    if (lockState(now, "", new Date()) !== "free") return { ok: false, busy: true, error: busyMessage(await lockHolderName(deckId, m.user.id)) };
    return { ok: false, error: msg("slides.changed"), latest };
  });
  return done.ok ? done.value : done;
}

/** Keeps text its author gave up for someone else's as a version; the draft stays. */
export async function keepReportText(deckId: string, markdown: string): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { m } = await slides(deckId, "edit");
    if (invalidText(markdown)) throw new UserError(msg("content.invalid"));
    if (!markdown.trim()) return null;
    await withTransaction(async (tx) => {
      const [fresh] = await tx.select().from(decks).where(eq(decks.id, deckId)).for("update");
      if (!fresh) throw new UserError(msg("slides.missing"));
      // a try whose answer got lost is made again
      const [newest] = await tx.select({ markdown: deckVersions.markdown, note: deckVersions.note }).from(deckVersions).where(eq(deckVersions.deckId, deckId)).orderBy(desc(deckVersions.version)).limit(1);
      if (newest?.note === "kept:mine" && newest.markdown === markdown) return;
      await keepVersion(fresh, m.org, markdown, m.user.id, "kept:mine", await loadDeckData(deckId, tx), tx);
    }).catch(notSaved(msg("project.info"), msg("step.unknown")));
    return null;
  });
}

/** Theme switch from the studio's theme tag. Takes effect in the preview at once and in the next version. */
export async function setReportTheme(deckId: string, theme: string): Promise<void> {
  const { m } = await slides(deckId, "edit");
  if (!isThemeSlug(theme)) throw new Error("主题不存在");
  await db.update(decks).set({ theme, updatedAt: new Date() }).where(eq(decks.id, deckId));
  await recordEdit(m.user.id, deckId);
  revalidatePath(`/slides/${deckId}`);
}

/** Marks the report as submitted (only submitted reports are read by later boss Q&A). */
export async function submitReport(deckId: string): Promise<void> {
  const { m } = await slides(deckId, "edit");
  await db.update(decks).set({ submittedAt: new Date(), updatedAt: new Date() }).where(eq(decks.id, deckId));
  await recordEdit(m.user.id, deckId);
  revalidatePath(`/slides/${deckId}`);
  revalidatePath("/home");
}

/** As `slides`, for the dialogs' forms: a missing level comes back to the dialog as a message, not the error page. */
async function formTarget(id: string, action: Action, tab: string) {
  const r = await slides(id, action).catch((e) => {
    if (e instanceof Error && e.message === "forbidden") return null;
    throw e;
  });
  if (!r) redirect(`/slides/${id}?tab=${tab}&${errorQuery(msg("forbidden"))}`);
  return r;
}

/**
 * Publishes the current slides (Markdown, numbers and translations) to the short link, with the changes to the link's
 * password, expiry and email gate. Creating the link needs 可管理, an editor may publish to a live one, and only 可管理
 * changes the access settings (publishFromForm). `mark` says which slides and numbers the dialog was about,
 * `timeZone` in which one it showed its days.
 */
export async function publishSlides(id: string, mark: string, timeZone: string, edits: Edits): Promise<FormSaved> {
  if ((id as unknown) instanceof FormData) redirect(`/slides/${(id as unknown as FormData).get("id")}?tab=publish&${errorQuery(msg("form.outdated"))}`);
  return answerForm(async () => {
    const { m, deck } = await slides(id, "edit");
    return publishFromForm(m, deck, edits, timeZone, mark);
  });
}

/** Saves who can open the link and until when (可管理 only), without publishing. `timeZone` as in publishSlides. */
export async function saveSlidesLink(id: string, timeZone: string, edits: Edits): Promise<FormSaved> {
  return answerForm(async () => {
    const { m, deck } = await slides(id, "manage");
    return saveLinkFromForm(m, deck, edits, timeZone);
  });
}

/** Turns the public link off (可管理 only). */
export async function revokeSlidesLink(formData: FormData) {
  const id = String(formData.get("id"));
  await formTarget(id, "manage", "publish");
  await revokePublication(id);
  revalidatePath(`/slides/${id}`);
  redirect(`/slides/${id}?tab=publish`);
}

/**
 * Makes an earlier version, with the numbers it had, the draft again; the link keeps what was published until the next
 * publish. `version` is the one it became, `before` the one that holds what it replaced. Takes the edit lock, so it cannot land in the middle of an AI turn. `base` marks the draft it is to replace.
 */
export async function restoreSlidesVersion(deckId: string, version: number, base: string): Promise<ActionResult<{ markdown: string; mark: string; data: DeckData; version: number; before: number | null }>> {
  return attempt(async () => {
    const { m } = await slides(deckId, "edit");
    if (!(await acquireLock(deckId, m.user.id, { renew: false }))) throw new UserError(busyMessage(await lockHolderName(deckId, m.user.id)));
    try {
      const restored = await restoreVersion(deckId, m.org, m.user.id, version, base).catch(notSaved(msg("version.restore"), msg("step.unknown")));
      if (!restored) throw new UserError(msg("version.missing"));
      revalidatePath(`/slides/${deckId}`);
      return { markdown: restored.markdown, mark: markOf(restored.markdown), data: restored.data, version: restored.version, before: restored.before };
    } finally {
      await releaseLock(deckId, m.user.id);
    }
  });
}

/** The versions of slides or a free page right before `before`, for whoever may open it: the studio lists the newest itself. */
export async function earlierVersions(deckId: string, before: number): Promise<VersionRow[]> {
  const { deck } = await shared(deckId, "view");
  if (!Number.isInteger(before)) throw new Error("版本号无效");
  return listVersions(deck, before);
}

// ---------- Translations: editing them spends AI quota, so they need 可编辑 ----------

const languagesTab = (id: string, q: Record<string, string> = {}) => `/slides/${id}?${new URLSearchParams({ tab: "languages", ...q })}`;
const languagesFailed = (id: string, e: Message, q?: Record<string, string>) => `${languagesTab(id, q)}&${errorQuery(e)}`;
const translateFailed = (code: "translate.failed" | "translate.unfinished") => (e: unknown) => (e instanceof CommitUnknown ? e.said : msg(code, { reason: describeAiError(e) }));

async function translateInto(m: Membership, deck: typeof decks.$inferSelect, lang: string, signal: AbortSignal): Promise<Untranslated> {
  const { markdown, provider, untranslated } = await translateMarkdown({ orgId: m.org.id, deckId: deck.id, userId: m.user.id, markdown: deck.markdown, from: deck.lang, to: lang, signal });
  const row = { markdown, sourceMarkdown: deck.markdown, sourceVersionId: SOURCE_KEPT, stale: false, provider, updatedAt: new Date() };
  await db.insert(deckTranslations).values({ deckId: deck.id, lang, ...row })
    .onConflictDoUpdate({ target: [deckTranslations.deckId, deckTranslations.lang], set: row })
    .catch((e) => { throw new CommitUnknown(e, msg("step.unknown")); });
  return { lang, texts: untranslated };
}

export async function translateSlides(formData: FormData) {
  const signal = deadline(TURN_BUDGET_MS, Date.now());
  const id = String(formData.get("id"));
  const lang = String(formData.get("lang") ?? "");
  const { m, deck } = await formTarget(id, "edit", "languages");
  if (!lang || lang === deck.lang) redirect(languagesTab(id));
  if (!aiConfigured()) redirect(languagesFailed(id, SITE_PROBLEM));
  const result = await translateInto(m, deck, lang, signal).catch(translateFailed("translate.failed"));
  if ("code" in result) redirect(languagesFailed(id, result));
  revalidatePath(`/slides/${id}`);
  redirect(languagesTab(id, { done: lang, ...untranslatedQuery(deck.markdown, [result]) }));
}

/** One language after the other, all within one time limit. Each is saved when it is done, so what comes after it can fail alone. */
export async function translateAllStaleSlides(formData: FormData) {
  const signal = deadline(TURN_BUDGET_MS, Date.now());
  const id = String(formData.get("id"));
  const { m, deck } = await formTarget(id, "edit", "languages");
  const translations = await db.select().from(deckTranslations).where(and(eq(deckTranslations.deckId, id), ne(deckTranslations.lang, deck.lang)));
  const results: Untranslated[] = [];
  for (const { lang } of translations.filter((t) => !isTranslationOf(t, deck.markdown))) {
    const result = await translateInto(m, deck, lang, signal).catch(translateFailed("translate.unfinished"));
    if ("code" in result) redirect(languagesFailed(id, result, untranslatedQuery(deck.markdown, results)));
    results.push(result);
  }
  revalidatePath(`/slides/${id}`);
  redirect(languagesTab(id, { done: "all", ...untranslatedQuery(deck.markdown, results) }));
}

export async function removeSlidesTranslation(formData: FormData) {
  const id = String(formData.get("id"));
  await formTarget(id, "edit", "languages");
  await db.delete(deckTranslations).where(and(eq(deckTranslations.deckId, id), eq(deckTranslations.lang, String(formData.get("lang")))));
  revalidatePath(`/slides/${id}`);
  redirect(languagesTab(id));
}

/** Pushes the translations of the live version to its link without publishing a new version. */
export async function republishSlidesLanguages(formData: FormData) {
  const id = String(formData.get("id"));
  const { m } = await formTarget(id, "edit", "languages");
  const pushed = await pushLanguages(id, m.org);
  revalidatePath(`/slides/${id}`);
  redirect(languagesTab(id, pushed ? { done: "published" } : {}));
}

/** Deletes the report (可管理 only), with everything that belongs to it (see deleteSpaceDeck). */
export async function deleteReport(deckId: string): Promise<ActionResult<null>> {
  const result = await attempt(async () => {
    const { m } = await slides(deckId, "manage");
    await deleteSpaceDeck(m.org.id, deckId).catch(notSaved(msg("project.delete"), msg("step.unknown")));
    return null;
  });
  if (result.ok) {
    revalidatePath("/home");
    redirect("/slides");
  }
  return result;
}

// ---------- Sharing (spec 6.9) ----------

export type Principal = { kind: "user" | "department" | "role"; id: string };
export type Visibility = "inherit" | "private" | "org";
export type ShareState = {
  /** Null in a personal space with nobody else and no department: there is nobody to choose for. What everyone may see can still be taken back. */
  visibility: Visibility | null;
  grants: { id: string; kind: Principal["kind"]; principalId: string; name: string; level: Level }[];
  inherited: InheritedRow[];
};

const ROLE_NAMES: Record<"admin" | "rep", string> = { admin: "角色：管理员", rep: "角色：成员" };

/** Collaborators and inherited access of a report or free page, for the share dialog. */
export async function loadShare(deckId: string): Promise<ShareState> {
  const { m, deck } = await shared(deckId, "view");
  return shareState(m.org, deck);
}

async function hasOthers(org: Membership["org"]): Promise<boolean> {
  if (!org.settings.personalOf) return true;
  const [people, depts] = await Promise.all([
    db.select({ id: members.id }).from(members).where(eq(members.orgId, org.id)).limit(2),
    db.select({ id: departments.id }).from(departments).where(eq(departments.orgId, org.id)).limit(1),
  ]);
  return people.length > 1 || depts.length > 0;
}

async function shareState(org: Membership["org"], deck: typeof decks.$inferSelect): Promise<ShareState> {
  const orgId = org.id;
  const [rows, [owner], [dept], space, others] = await Promise.all([
    db.select().from(deckPermissions).where(eq(deckPermissions.deckId, deck.id)),
    db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, deck.ownerId)).limit(1),
    deck.departmentId ? db.select({ name: departments.name }).from(departments).where(eq(departments.id, deck.departmentId)).limit(1) : Promise.resolve([]),
    loadSpace(deck.departmentId),
    hasOthers(org),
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
    visibility: others || deck.visibility === "org" ? deck.visibility : null,
    grants: rows.map((r) => ({ id: r.id, kind: r.principalKind, principalId: r.principalId, name: names[`${r.principalKind}:${r.principalId}`] ?? "—", level: r.level })),
    inherited: inheritedAccess({ visibility: deck.visibility, department: dept?.name ?? null, space, owner: owner?.name || owner?.email || "" }),
  };
}

/** People, departments and roles of the project's org matching the query (collaborators are internal only). */
export async function searchCollaborators(deckId: string, query: string): Promise<(Principal & { name: string; detail: string })[]> {
  const { m } = await shared(deckId, "addCollaborator");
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
    const { m, deck } = await shared(deckId, "addCollaborator");
    if (!LEVELS.includes(level) || !(await inOrg(m.org.id, principal))) throw new UserError(msg("share.collaborator"));
    const access = await accessFor(m.user.id, m.org.id, deck);
    const [existing] = await db.select({ id: deckPermissions.id }).from(deckPermissions)
      .where(and(eq(deckPermissions.deckId, deckId), eq(deckPermissions.principalKind, principal.kind), eq(deckPermissions.principalId, principal.id))).limit(1);
    const problem = grantProblem(access.level, level, !!existing, access);
    if (problem) throw new UserError(problem);
    await db.insert(deckPermissions).values({ deckId, principalKind: principal.kind, principalId: principal.id, level })
      .onConflictDoUpdate({ target: [deckPermissions.deckId, deckPermissions.principalKind, deckPermissions.principalId], set: { level } });
    revalidatePath("/home");
    return shareState(m.org, deck);
  });
}

/** Removes a collaborator (manage only). */
export async function revoke(deckId: string, permissionId: string): Promise<ActionResult<ShareState>> {
  return attempt(async () => {
    const { m, deck } = await shared(deckId, "manage");
    await db.delete(deckPermissions).where(and(eq(deckPermissions.id, permissionId), eq(deckPermissions.deckId, deckId)));
    revalidatePath("/home");
    return shareState(m.org, deck);
  });
}

/** Inherit the department space, private (own collaborators only), or visible to the whole org (manage only). */
export async function setVisibility(deckId: string, visibility: Visibility): Promise<ActionResult<ShareState>> {
  return attempt(async () => {
    const { m, deck } = await shared(deckId, "manage");
    if (!["inherit", "private", "org"].includes(visibility)) throw new UserError(msg("share.visibility"));
    await db.update(decks).set({ visibility, updatedAt: new Date() }).where(eq(decks.id, deckId));
    revalidatePath("/home");
    return shareState(m.org, { ...deck, visibility });
  });
}
