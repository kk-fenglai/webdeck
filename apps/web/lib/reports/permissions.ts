/**
 * The one permission check for decks (spec 6.9). Every read/write path for reports calls
 * levelFor / requireLevel; do not write ad-hoc checks elsewhere.
 *
 * - A deck from another org, or a user who is not a member of orgId, gets null.
 * - kind = "report": DingTalk-style levels via resolveLevel (permissions-core.ts).
 * - kind = "proposal": today's rule, unchanged. "manage" for the owner or an org admin,
 *   null otherwise; requireLevel lets that "manage" through for every action, ignoring
 *   docDefaults and space settings, so callers can use these functions uniformly.
 */
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { deckPermissions, decks, deckSources, departmentMembers, departments, members, orgs, spaceSettings } from "@/lib/db/schema";
import { can, DEFAULT_DOC_DEFAULTS, DEFAULT_SPACE_SETTINGS, resolveLevel, type Action } from "./permissions-core";
import type { DocDefaults, Level, SpaceSettings } from "./types";

export type PermissionDeck = Pick<typeof decks.$inferSelect, "id" | "orgId" | "ownerId" | "kind" | "departmentId" | "visibility">;

export async function loadSpace(departmentId: string | null): Promise<SpaceSettings | null> {
  if (!departmentId) return null;
  const [row] = await db.select().from(spaceSettings).where(eq(spaceSettings.departmentId, departmentId)).limit(1);
  if (!row) return DEFAULT_SPACE_SETTINGS;
  return { defaultMemberLevel: row.defaultMemberLevel, allowExternalShare: row.allowExternalShare, allowDownload: row.allowDownload, watermark: row.watermark };
}

export async function loadDocDefaults(orgId: string): Promise<DocDefaults> {
  const [row] = await db.select({ settings: orgs.settings }).from(orgs).where(eq(orgs.id, orgId)).limit(1);
  return { ...DEFAULT_DOC_DEFAULTS, ...row?.settings.docDefaults };
}

async function resolve(userId: string, orgId: string, deck: PermissionDeck): Promise<{ level: Level | null; space: SpaceSettings | null }> {
  if (deck.orgId !== orgId) return { level: null, space: null };
  const [member] = await db.select({ role: members.role }).from(members).where(and(eq(members.userId, userId), eq(members.orgId, orgId))).limit(1);
  if (!member) return { level: null, space: null };

  if (deck.kind !== "report") {
    return { level: member.role === "admin" || deck.ownerId === userId ? "manage" : null, space: null };
  }

  const [userDepartments, grants, space] = await Promise.all([
    db.select({ id: departmentMembers.departmentId, role: departmentMembers.role })
      .from(departmentMembers)
      .innerJoin(departments, eq(departments.id, departmentMembers.departmentId))
      .where(and(eq(departmentMembers.userId, userId), eq(departments.orgId, orgId))),
    db.select({ principalKind: deckPermissions.principalKind, principalId: deckPermissions.principalId, level: deckPermissions.level })
      .from(deckPermissions)
      .where(eq(deckPermissions.deckId, deck.id)),
    loadSpace(deck.departmentId),
  ]);

  const level = resolveLevel({
    user: { id: userId, orgRole: member.role, departments: userDepartments },
    deck: { ownerId: deck.ownerId, departmentId: deck.departmentId, visibility: deck.visibility },
    grants,
    space,
  });
  return { level, space };
}

/** The user's final level on the deck, or null when they may not open it. */
export async function levelFor(userId: string, orgId: string, deck: PermissionDeck): Promise<Level | null> {
  return (await resolve(userId, orgId, deck)).level;
}

/**
 * Everything a page needs to decide what to show: the level, the space ceiling and the company defaults.
 * Pass the result to `can()`; server actions still re-check with requireLevel.
 */
export async function accessFor(userId: string, orgId: string, deck: PermissionDeck): Promise<{ level: Level | null; space: SpaceSettings | null; docDefaults: DocDefaults }> {
  const [{ level, space }, docDefaults] = await Promise.all([resolve(userId, orgId, deck), loadDocDefaults(orgId)]);
  return { level, space, docDefaults };
}

/** Returns the user's level when it allows the action; otherwise throws new Error("forbidden"). */
export async function requireLevel(userId: string, orgId: string, deck: PermissionDeck, action: Action): Promise<Level> {
  const { level, space } = await resolve(userId, orgId, deck);
  if (!level) throw new Error("forbidden");
  if (deck.kind !== "report") return level;
  if (!can(level, action, { docDefaults: await loadDocDefaults(orgId), space })) throw new Error("forbidden");
  return level;
}

/**
 * Whether the user may download a report source file (knowledge_files.purpose = "report"): they need
 * "download" on at least one report in the org that the file is attached to (deck_sources).
 */
export async function canDownloadReportFile(userId: string, orgId: string, fileId: string): Promise<boolean> {
  const linked = await db
    .select({ id: decks.id, orgId: decks.orgId, ownerId: decks.ownerId, kind: decks.kind, departmentId: decks.departmentId, visibility: decks.visibility })
    .from(deckSources)
    .innerJoin(decks, eq(decks.id, deckSources.deckId))
    .where(and(eq(deckSources.fileId, fileId), eq(decks.orgId, orgId), eq(decks.kind, "report")));
  for (const deck of linked) {
    try {
      await requireLevel(userId, orgId, deck, "download");
      return true;
    } catch { /* try the next linked report */ }
  }
  return false;
}
