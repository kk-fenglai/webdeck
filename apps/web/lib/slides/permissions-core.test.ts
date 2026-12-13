import test from "node:test";
import assert from "node:assert/strict";
import { resolveLevel, can, DEFAULT_DOC_DEFAULTS, type Facts } from "./permissions-core";
import type { SpaceSettings } from "./types";

const space = (over: Partial<SpaceSettings> = {}): SpaceSettings => ({ defaultMemberLevel: "view", allowExternalShare: true, allowDownload: true, watermark: false, ...over });

function facts(over: { user?: Partial<Facts["user"]>; deck?: Partial<Facts["deck"]>; grants?: Facts["grants"]; space?: SpaceSettings | null } = {}): Facts {
  return {
    user: { id: "u1", orgRole: "rep", departments: [], ...over.user },
    deck: { ownerId: "owner", departmentId: "sales", visibility: "inherit", ...over.deck },
    grants: over.grants ?? [],
    space: over.space === undefined ? space() : over.space,
  };
}

test("org admin is always manage", () => {
  assert.equal(resolveLevel(facts({ user: { orgRole: "admin" } })), "manage");
  assert.equal(resolveLevel(facts({ user: { orgRole: "admin" }, deck: { visibility: "private" }, space: space({ allowDownload: false }) })), "manage");
});

test("owner is manage", () => {
  assert.equal(resolveLevel(facts({ user: { id: "owner" }, deck: { visibility: "private" } })), "manage");
});

test("inherit: department member gets space defaultMemberLevel", () => {
  const user = { departments: [{ id: "sales", role: "member" as const }] };
  assert.equal(resolveLevel(facts({ user })), "view");
  assert.equal(resolveLevel(facts({ user, space: space({ defaultMemberLevel: "edit" }) })), "edit");
  // no space_settings row: default member level is view
  assert.equal(resolveLevel(facts({ user, space: null })), "view");
  // membership of another department grants nothing
  assert.equal(resolveLevel(facts({ user: { departments: [{ id: "ops", role: "member" }] } })), null);
});

test("inherit: department lead gets manage", () => {
  assert.equal(resolveLevel(facts({ user: { departments: [{ id: "sales", role: "lead" }] } })), "manage");
});

test("private: department membership grants nothing, explicit grants still apply", () => {
  const deck = { visibility: "private" as const };
  assert.equal(resolveLevel(facts({ deck, user: { departments: [{ id: "sales", role: "lead" }] } })), null);
  assert.equal(resolveLevel(facts({ deck, grants: [{ principalKind: "user", principalId: "u1", level: "edit" }] })), "edit");
  assert.equal(resolveLevel(facts({ deck, user: { departments: [{ id: "ops", role: "member" }] }, grants: [{ principalKind: "department", principalId: "ops", level: "download" }] })), "download");
  assert.equal(resolveLevel(facts({ deck, grants: [{ principalKind: "role", principalId: "rep", level: "view" }] })), "view");
});

test("org visibility: any org member gets at least view", () => {
  assert.equal(resolveLevel(facts({ deck: { visibility: "org" } })), "view");
  assert.equal(resolveLevel(facts({ deck: { visibility: "org", departmentId: null } })), "view");
});

test("multiple paths take the highest level", () => {
  const f = facts({
    deck: { visibility: "org" },
    user: { departments: [{ id: "sales", role: "member" }, { id: "ops", role: "member" }] },
    grants: [
      { principalKind: "role", principalId: "rep", level: "download" },
      { principalKind: "department", principalId: "ops", level: "edit" },
      { principalKind: "user", principalId: "u1", level: "view" },
      { principalKind: "user", principalId: "someone-else", level: "manage" },
      { principalKind: "role", principalId: "admin", level: "manage" },
    ],
  });
  assert.equal(resolveLevel(f), "edit");
});

test("space allowDownload=false caps download to view for non-managers", () => {
  const capped = space({ allowDownload: false });
  const grant = (level: "download" | "edit" | "manage") => [{ principalKind: "user" as const, principalId: "u1", level }];
  assert.equal(resolveLevel(facts({ space: capped, grants: grant("download") })), "view");
  assert.equal(resolveLevel(facts({ space: capped, grants: grant("edit") })), "edit");
  assert.equal(resolveLevel(facts({ space: capped, grants: grant("manage") })), "manage");
  const ctx = { docDefaults: DEFAULT_DOC_DEFAULTS, space: capped };
  assert.equal(can("edit", "download", ctx), false);
  assert.equal(can("manage", "download", ctx), true);
  assert.equal(can("download", "download", { docDefaults: DEFAULT_DOC_DEFAULTS, space: space() }), true);
  assert.equal(can("view", "download", { docDefaults: DEFAULT_DOC_DEFAULTS, space: space() }), false);
  assert.equal(can("download", "download", { docDefaults: { ...DEFAULT_DOC_DEFAULTS, download: "edit" }, space: null }), false);
});

test("no path returns null", () => {
  assert.equal(resolveLevel(facts()), null);
  assert.equal(resolveLevel(facts({ deck: { departmentId: null } })), null);
  assert.equal(can(null, "view", { docDefaults: DEFAULT_DOC_DEFAULTS, space: null }), false);
});

test("can(): shareExternal requires manage and space.allowExternalShare and docDefaults.externalShare", () => {
  const d = DEFAULT_DOC_DEFAULTS;
  assert.equal(can("manage", "shareExternal", { docDefaults: d, space: space() }), true);
  assert.equal(can("manage", "shareExternal", { docDefaults: d, space: null }), true);
  assert.equal(can("edit", "shareExternal", { docDefaults: d, space: space() }), false);
  assert.equal(can("manage", "shareExternal", { docDefaults: d, space: space({ allowExternalShare: false }) }), false);
  assert.equal(can("manage", "shareExternal", { docDefaults: { ...d, externalShare: false }, space: space() }), false);
});

test("can(): addCollaborator follows docDefaults.addCollaborators", () => {
  const ctx = (addCollaborators: "edit" | "manage") => ({ docDefaults: { ...DEFAULT_DOC_DEFAULTS, addCollaborators }, space: null });
  assert.equal(can("edit", "addCollaborator", ctx("edit")), true);
  assert.equal(can("download", "addCollaborator", ctx("edit")), false);
  assert.equal(can("edit", "addCollaborator", ctx("manage")), false);
  assert.equal(can("manage", "addCollaborator", ctx("manage")), true);
  // basic actions
  assert.equal(can("view", "view", ctx("edit")), true);
  assert.equal(can("download", "edit", ctx("edit")), false);
  assert.equal(can("edit", "manage", ctx("edit")), false);
});

test("former proposals (no department, visible to the org): owner and admins manage, other members only view", () => {
  const proposal = { departmentId: null, visibility: "org" as const };
  assert.equal(resolveLevel(facts({ user: { id: "owner" }, deck: proposal, space: null })), "manage");
  assert.equal(resolveLevel(facts({ user: { orgRole: "admin" }, deck: proposal, space: null })), "manage");
  assert.equal(resolveLevel(facts({ deck: proposal, space: null })), "view");
});

test("new slides without a department are private to the owner (and admins)", () => {
  const fresh = { departmentId: null, visibility: "inherit" as const };
  assert.equal(resolveLevel(facts({ user: { id: "owner" }, deck: fresh, space: null })), "manage");
  assert.equal(resolveLevel(facts({ deck: fresh, space: null })), null);
});
