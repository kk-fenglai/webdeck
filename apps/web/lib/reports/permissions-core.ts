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

/**
 * The user's final level on a report, or null when no path grants access.
 * Org admins and the owner are always manage. Otherwise the highest of: explicit grants
 * (user, department, role), the department space when visibility is "inherit"
 * (lead = manage, member = space.defaultMemberLevel), and view when visibility is "org".
 * The space ceiling only lowers "download" to "view" when the space forbids downloads.
 */
export function resolveLevel(f: Facts): Level | null {
  if (f.user.orgRole === "admin" || f.deck.ownerId === f.user.id) return "manage";

  const deptIds = new Set(f.user.departments.map((d) => d.id));
  const candidates: Level[] = [];
  for (const g of f.grants) {
    if (
      (g.principalKind === "user" && g.principalId === f.user.id) ||
      (g.principalKind === "department" && deptIds.has(g.principalId)) ||
      (g.principalKind === "role" && g.principalId === f.user.orgRole)
    ) candidates.push(g.level);
  }

  if (f.deck.visibility === "inherit" && f.deck.departmentId) {
    const membership = f.user.departments.find((d) => d.id === f.deck.departmentId);
    if (membership) candidates.push(membership.role === "lead" ? "manage" : (f.space ?? DEFAULT_SPACE_SETTINGS).defaultMemberLevel);
  }
  if (f.deck.visibility === "org") candidates.push("view");

  const level = highest(candidates);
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
