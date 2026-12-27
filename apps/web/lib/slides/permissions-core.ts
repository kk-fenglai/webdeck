/**
 * Report permission levels modelled on DingTalk Docs (spec 6.9). Pure: no @/lib/db.
 * Level order: manage > edit > download > view.
 */
import type { DocDefaults, Level, SpaceSettings } from "./types";

export type Facts = {
  user: { id: string; orgRole: "admin" | "rep"; departments: { id: string; role: "lead" | "member" }[] };
  deck: { ownerId: string; departmentId: string | null; visibility: "inherit" | "private" | "org" };
  grants: { principalKind: "user" | "department" | "role"; principalId: string; level: Level }[];
  space: SpaceSettings | null;
};

export type Action = "view" | "download" | "edit" | "addCollaborator" | "manage" | "shareExternal";

/** Company defaults from spec 6.9, used when orgs.settings.docDefaults is absent. */
export const DEFAULT_DOC_DEFAULTS: DocDefaults = {
  externalShare: true,
  addCollaborators: "edit",
  internalOnly: true,
  download: "download",
  watermark: false,
};

/** Space security settings used when a department has no space_settings row. */
export const DEFAULT_SPACE_SETTINGS: SpaceSettings = {
  defaultMemberLevel: "view",
  allowExternalShare: true,
  allowDownload: true,
  watermark: false,
};

const RANK: Record<Level, number> = { view: 1, download: 2, edit: 3, manage: 4 };

const atLeast = (level: Level, min: Level) => RANK[level] >= RANK[min];

function highest(levels: Level[]): Level | null {
  let best: Level | null = null;
  for (const l of levels) if (!best || RANK[l] > RANK[best]) best = l;
  return best;
}

/** One way a user gets to a report, and the level it gives. */
export type Path = { level: Level } & ({ via: "owner" | "user" | "org" | "admin" } | { via: "department"; id: string } | { via: "role"; role: "admin" | "rep" });

/**
 * Every way the user gets to the report, from the most specific to the least: owner, added by name, a department
 * (the report's own first, the others as listed for the user), a role, visible to the company, org admin.
 * A department space counts when visibility is "inherit": lead = manage, member = space.defaultMemberLevel.
 */
export function pathsTo({ user, deck, grants, space }: Facts): Path[] {
  const granted = (kind: Facts["grants"][number]["principalKind"], id: string) => grants.filter((g) => g.principalKind === kind && g.principalId === id).map((g) => g.level);
  const ownFirst = [...user.departments].sort((a, b) => Number(b.id === deck.departmentId) - Number(a.id === deck.departmentId));
  const paths: Path[] = [];
  if (deck.ownerId === user.id) paths.push({ via: "owner", level: "manage" });
  for (const level of granted("user", user.id)) paths.push({ via: "user", level });
  for (const { id, role } of ownFirst) {
    if (deck.visibility === "inherit" && id === deck.departmentId) paths.push({ via: "department", id, level: role === "lead" ? "manage" : (space ?? DEFAULT_SPACE_SETTINGS).defaultMemberLevel });
    for (const level of granted("department", id)) paths.push({ via: "department", id, level });
  }
  for (const level of granted("role", user.orgRole)) paths.push({ via: "role", role: user.orgRole, level });
  if (deck.visibility === "org") paths.push({ via: "org", level: "view" });
  if (user.orgRole === "admin") paths.push({ via: "admin", level: "manage" });
  return paths;
}

/**
 * The user's final level on a report, or null when no path grants access: the highest that any path gives.
 * The space ceiling only lowers "download" to "view" when the space forbids downloads.
 */
export function resolveLevel(f: Facts): Level | null {
  const level = highest(pathsTo(f).map((p) => p.level));
  if (level === "download" && f.space && !f.space.allowDownload) return "view";
  return level;
}

/**
 * Whether a level allows an action under the company defaults and the space ceiling.
 * When the space forbids downloads only manage may still download; edit keeps editing.
 */
export function can(level: Level | null, action: Action, ctx: { docDefaults: DocDefaults; space: SpaceSettings | null }): boolean {
  if (!level) return false;
  const space = ctx.space ?? DEFAULT_SPACE_SETTINGS;
  switch (action) {
    case "view":
      return true;
    case "download":
      return space.allowDownload ? atLeast(level, ctx.docDefaults.download) : level === "manage";
    case "edit":
      return atLeast(level, "edit");
    case "addCollaborator":
      return atLeast(level, ctx.docDefaults.addCollaborators);
    case "manage":
      return level === "manage";
    case "shareExternal":
      return level === "manage" && ctx.docDefaults.externalShare && space.allowExternalShare;
  }
}
