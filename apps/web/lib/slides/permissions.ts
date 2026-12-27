/**
 * The one permission check for decks (spec 6.9). Every read/write path for reports calls
 * levelFor / requireLevel; do not write ad-hoc checks elsewhere.
 *
 * - A deck from another org, or a user who is not a member of orgId, gets null.
 * - Every other case: DingTalk-style levels via resolveLevel (permissions-core.ts).
 */
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { deckPermissions, decks, deckSources, departmentMembers, departments, members, orgs, spaceSettings } from "@/lib/db/schema";
import { can, DEFAULT_DOC_DEFAULTS, DEFAULT_SPACE_SETTINGS, pathsTo, resolveLevel, type Action, type Facts, type Path } from "./permissions-core";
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

/** levelFor for many decks of one org at once. */
export async function levelsFor(userId: string, orgId: string, list: PermissionDeck[]): Promise<Map<string, Level | null>> {
  const reached = await reachFor(userId, orgId, list);
  return new Map(list.map((d) => [d.id, reached.get(d.id)?.level ?? null]));
}

/** The most specific way to a deck, with the department's name: what a list says about why one sees it. */
export type Why = { via: "owner" } | { via: "user" | "org" | "admin" } | { via: "department"; id: string; name: string } | { via: "role"; role: "admin" | "rep" };

/**
 * The decks among `list` that the user may open, each with their level and why. Four queries in total instead of about
 * four per deck. Same rules as resolve(); used where a page lists every report the user may open.
 */
export async function reachFor(userId: string, orgId: string, list: PermissionDeck[]): Promise<Map<string, { level: Level; why: Why }>> {
  const out = new Map<string, { level: Level; why: Why }>();
  const [member] = await db.select({ role: members.role }).from(members).where(and(eq(members.userId, userId), eq(members.orgId, orgId))).limit(1);
  if (!member) return out;
  const mine = list.filter((d) => d.orgId === orgId);
  const [userDepartments, grantRows, spaceRows] = mine.length === 0 ? [[], [], []] : await Promise.all([
    db.select({ id: departmentMembers.departmentId, role: departmentMembers.role, name: departments.name })
      .from(departmentMembers)
      .innerJoin(departments, eq(departments.id, departmentMembers.departmentId))
      .where(and(eq(departmentMembers.userId, userId), eq(departments.orgId, orgId)))
      .orderBy(asc(departments.sortOrder), asc(departments.name), asc(departments.id)),
    db.select({ deckId: deckPermissions.deckId, principalKind: deckPermissions.principalKind, principalId: deckPermissions.principalId, level: deckPermissions.level })
      .from(deckPermissions)
      .innerJoin(decks, eq(decks.id, deckPermissions.deckId))
      .where(eq(decks.orgId, orgId)),
    db.select({ space: spaceSettings })
      .from(spaceSettings)
      .innerJoin(departments, eq(departments.id, spaceSettings.departmentId))
      .where(eq(departments.orgId, orgId)),
  ]);
  const grants = new Map<string, Facts["grants"]>();
  for (const { deckId, ...g } of grantRows) grants.set(deckId, [...(grants.get(deckId) ?? []), g]);
  const spaces = new Map<string, SpaceSettings>(spaceRows.map(({ space: r }) => [r.departmentId, { defaultMemberLevel: r.defaultMemberLevel, allowExternalShare: r.allowExternalShare, allowDownload: r.allowDownload, watermark: r.watermark }]));
  const names = new Map(userDepartments.map((d) => [d.id, d.name]));
  for (const deck of mine) {
    const facts: Facts = {
      user: { id: userId, orgRole: member.role, departments: userDepartments },
      deck: { ownerId: deck.ownerId, departmentId: deck.departmentId, visibility: deck.visibility },
      grants: grants.get(deck.id) ?? [],
      space: deck.departmentId ? spaces.get(deck.departmentId) ?? DEFAULT_SPACE_SETTINGS : null,
    };
    const level = resolveLevel(facts);
    if (!level) continue;
    const [first] = pathsTo(facts);
    out.set(deck.id, { level, why: first.via === "department" ? { via: "department", id: first.id, name: names.get(first.id)! } : first });
  }
  return out;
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
  if (!can(level, action, { docDefaults: await loadDocDefaults(orgId), space })) throw new Error("forbidden");
  return level;
}

/**
 * Whether the user may download a source file of slides (a knowledge file with the slides purpose): they need
 * "download" on at least one deck in the org that the file is attached to (deck_sources).
 */
export async function canDownloadReportFile(userId: string, orgId: string, fileId: string): Promise<boolean> {
  const linked = await db
    .select({ id: decks.id, orgId: decks.orgId, ownerId: decks.ownerId, kind: decks.kind, departmentId: decks.departmentId, visibility: decks.visibility })
    .from(deckSources)
    .innerJoin(decks, eq(decks.id, deckSources.deckId))
    .where(and(eq(deckSources.fileId, fileId), eq(decks.orgId, orgId), eq(decks.kind, "slides")));
  for (const deck of linked) {
    try {
      await requireLevel(userId, orgId, deck, "download");
      return true;
    } catch { /* try the next linked report */ }
  }
  return false;
}
