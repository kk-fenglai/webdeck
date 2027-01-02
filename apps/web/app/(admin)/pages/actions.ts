"use server";
import { notFound, redirect, unstable_rethrow } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, isNull } from "drizzle-orm";
import { parseTheme } from "@webdeck/deck";
import { addDeck } from "@/lib/account-limits";
import { whyNotStart } from "@/lib/charging";
import { db, withTransaction } from "@/lib/db";
import { decks, deckVersions, departments } from "@/lib/db/schema";
import { requireProject, requireSpace } from "@/lib/tenant";
import { htmlLang, pageText } from "@/lib/content-lang";
import { ConnectorError } from "@/lib/connector/content";
import { createPage as saveFinished } from "@/lib/connector/pages";
import { pageLang } from "@/lib/first-turn";
import { createPageVersion, revokePublication, savePageText } from "@/lib/publish";
import { finishedPageProblem, IMPORTED } from "@/lib/pages/finished";
import { documentTitle } from "@/lib/public-html";
import { translate } from "@/lib/i18n/core";
import { getLang } from "@/lib/i18n/server";
import { acquireLock, busyMessage, lockHolderName, releaseLock } from "@/lib/pages/lock";
import type { Change } from "@/lib/pages/version-id";
import { requireLevel } from "@/lib/slides/permissions";
import { UserError } from "@/lib/errors";
import type { Action } from "@/lib/slides/permissions-core";
import { deleteSpaceDeck } from "@/lib/slides/delete";
import { recordEdit } from "@/lib/project-activity";
import { publishFromForm } from "@/lib/slides/publish-form";
import { saveInfo } from "@/lib/slides/info-form";
import type { Edits, FormSaved } from "@/lib/form-edits";
import { pageInfoFields } from "@/lib/form-fields";
import { answerForm } from "@/lib/save-form";
import type { ActionResult } from "@/app/(admin)/slides/actions";
import { errorQuery, msg, type Message } from "@/lib/i18n/errors";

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

/** The free page, with the caller in the org it belongs to, after checking the caller may perform `action` on it. */
async function page(id: string, action: Action) {
  const m = await requireProject(id);
  if (!m || m.deck.kind !== "page") notFound();
  const { deck } = m;
  await requireLevel(m.user.id, m.org.id, deck, action);
  return { m, deck };
}

/** As `page`, for the publish dialog's forms: a missing level comes back to the dialog as a message, not the error page. */
async function publishTarget(id: string, action: Action) {
  const r = await page(id, action).catch((e) => {
    if (e instanceof Error && e.message === "forbidden") return null;
    throw e;
  });
  if (!r) redirect(`/pages/${id}?tab=publish&${errorQuery(msg("forbidden"))}`);
  return r;
}

/** A live department of the caller's org, or undefined. */
async function department(orgId: string, id: string) {
  const [dept] = await db.select({ id: departments.id }).from(departments)
    .where(and(eq(departments.id, id), eq(departments.orgId, orgId), isNull(departments.archivedAt))).limit(1);
  return dept;
}

/**
 * Starts an empty free page. Filed under a department it lives in that department's space; without one it belongs to
 * its author alone until shared. `auto`: nobody chose the title. With `aiWrites` the AI writes its first version from
 * the studio's first turn, and no page is made when the balance is too low for that.
 */
export async function startPage(space: string, input: { title?: string; auto?: boolean; departmentId?: string | null; aiWrites?: boolean }): Promise<{ id: string } | { error: Message }> {
  const m = await requireSpace(space);
  const title = String(input.title ?? "").trim().slice(0, 120);
  if (!title) return { error: msg("project.name") };
  const departmentId = input.departmentId ? String(input.departmentId) : null;
  if (departmentId && !(await department(m.org.id, departmentId))) return { error: msg("department.missing") };
  const low = input.aiWrites ? await whyNotStart(m.user.id, false) : null;
  if (low) return { error: low };
  const made = await attempt(() => withTransaction((tx) => addDeck(tx, {
    orgId: m.org.id, ownerId: m.user.id, kind: "page", departmentId, title,
    lang: pageLang(title), theme: parseTheme(m.org.settings.defaultTheme), markdown: "",
  }, { auto: input.auto === true })));
  if (!made.ok) return { error: made.error };
  await recordEdit(m.user.id, made.value.id);
  revalidatePath("/home");
  return { id: made.value.id };
}

/** Saves a finished page as it is, the way the connector saves one: no AI reads or changes it. It is private until published. */
export async function importPage(space: string, input: { html: string; fileName?: string }): Promise<{ id: string } | { error: Message }> {
  const m = await requireSpace(space);
  const html = String(input.html ?? "");
  const problem = finishedPageProblem(html);
  if (problem) return { error: problem };
  const own = documentTitle(html);
  const title = own ?? (String(input.fileName ?? "").replace(/\.html?$/i, "").trim()
    || pageText(html).replace(/\s+/g, " ").trim().slice(0, 40) || translate(await getLang(), "自由页面"));
  try {
    const { id } = await saveFinished(m, { kind: "page", title, html }, { note: IMPORTED, auto: own !== null });
    revalidatePath("/home");
    return { id };
  } catch (e) {
    // the reason a person reads, where the connector put its own words around one
    if (e instanceof ConnectorError && e.cause instanceof UserError) return { error: e.cause.said };
    throw e;
  }
}

/**
 * The publish dialog's form: publishes the page's current version to its short link with the changes to the link's
 * password, expiry and email gate. Who may create or update the link follows publishProblem (creating it needs 可管理);
 * only 可管理 changes the access settings, an editor's publish keeps them (publishFromForm). `timeZone` is the one the
 * dialog showed its days in.
 */
export async function publishPage(id: string, timeZone: string, edits: Edits): Promise<FormSaved> {
  if ((id as unknown) instanceof FormData) redirect(`/pages/${(id as unknown as FormData).get("id")}?tab=publish&${errorQuery(msg("form.outdated"))}`);
  return answerForm(async () => {
    const { m, deck } = await page(id, "edit");
    return publishFromForm(m, deck, edits, timeZone);
  });
}

/** Turns the public link off (可管理 only). */
export async function revokePageLink(formData: FormData) {
  const id = String(formData.get("id"));
  await publishTarget(id, "manage");
  await revokePublication(id);
  revalidatePath(`/pages/${id}`);
  redirect(`/pages/${id}?tab=publish`);
}

/** Renames the page and files it under a department or none. Renaming needs edit; moving it changes who sees it, so that needs 可管理. */
export async function updatePageInfo(deckId: string, edits: Edits): Promise<FormSaved> {
  return answerForm(async () => {
    const { m, deck } = await page(deckId, "edit");
    return saveInfo(m, deck, edits, pageInfoFields);
  });
}

/** Deletes the page (可管理 only), its versions, images and link with it. */
export async function deletePage(deckId: string): Promise<ActionResult<null>> {
  const result = await attempt(async () => {
    const { m } = await page(deckId, "manage");
    await deleteSpaceDeck(m.org.id, deckId);
    return null;
  });
  if (result.ok) {
    revalidatePath("/home");
    redirect("/home");
  }
  return result;
}

/** Changes words of the page by hand: `run` counts them in the version `base`, where they read `was`. No AI has a part in it, and nothing is charged. */
export async function editPageText(deckId: string, change: Change): Promise<ActionResult<{ versionId: string; mark: string }>> {
  return attempt(async () => {
    const { m } = await page(deckId, "edit");
    const { versionId, mark } = await savePageText(deckId, m.user.id, { base: String(change.base), run: Number(change.run), was: String(change.was), text: String(change.text) });
    return { versionId, mark };
  });
}

/**
 * Makes an earlier version the newest one. It takes the page's edit lock like an AI turn, so it cannot land in the
 * middle of someone's turn; the link keeps serving what was published until the page is published again.
 */
export async function restorePageVersion(deckId: string, versionId: string): Promise<ActionResult<{ versionId: string; version: number }>> {
  return attempt(async () => {
    const { m, deck } = await page(deckId, "edit");
    const [v] = await db.select({ html: deckVersions.html, version: deckVersions.version }).from(deckVersions)
      .where(and(eq(deckVersions.id, versionId), eq(deckVersions.deckId, deckId))).limit(1);
    if (!v) throw new UserError(msg("version.missing"));
    if (!(await acquireLock(deckId, m.user.id, { renew: false }))) throw new UserError(busyMessage(await lockHolderName(deckId, m.user.id)));
    try {
      const saved = await createPageVersion(deck, v.html, m.user.id, `回退到第 ${v.version} 版`, deck.currentVersionId, undefined, htmlLang(v.html));
      revalidatePath(`/pages/${deckId}`);
      return saved;
    } finally {
      await releaseLock(deckId, m.user.id);
    }
  });
}
