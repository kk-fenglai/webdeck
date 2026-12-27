"use server";
import { revalidatePath } from "next/cache";
import { and, eq, max } from "drizzle-orm";
import { db } from "@/lib/db";
import { departmentMembers, departments, members, spaceSettings } from "@/lib/db/schema";
import { requireSpaceAdmin } from "@/lib/tenant";
import { UserError } from "@/lib/errors";
import { msg } from "@/lib/i18n/errors";
import { LEVELS } from "@/lib/slides/sharing";
import type { DbExecutor } from "@/lib/publish";
import type { Edits, FormSaved } from "@/lib/form-edits";
import { departmentFields, NEW_DEPARTMENT, spaceFields } from "@/lib/form-fields";
import { saveForm, toWrite } from "@/lib/save-form";

type Cadence = "weekly" | "monthly" | "quarterly";
const CADENCES: Cadence[] = ["weekly", "monthly", "quarterly"];
const PAGE = "/settings/departments";

/** The department when it belongs to the admin's org; throws otherwise. */
async function ownDepartment(orgId: string, id: string, exec: DbExecutor = db) {
  const row = exec.select().from(departments).where(and(eq(departments.id, id), eq(departments.orgId, orgId)));
  // in a transaction the row stays locked, so that saves of one department take turns
  const [d] = await (exec === db ? row : row.for("update"));
  if (!d) throw new UserError(msg("department.missing"));
  return d;
}

const named = (name: string, cadence: string) => {
  const d = { name: name.trim().slice(0, 60), cadence: cadence as Cadence };
  if (!d.name || !CADENCES.includes(d.cadence)) throw new UserError(msg("content.invalid"));
  return d;
};

/** Creates a department. Org admins only. The form then holds what an empty one does. */
export async function addDepartment(space: string, edits: Edits): Promise<FormSaved> {
  const m = await requireSpaceAdmin(space);
  const saved = await saveForm(async (tx) => {
    const set = { ...NEW_DEPARTMENT, ...toWrite(edits, NEW_DEPARTMENT) };
    const department = named(set.name, set.cadence);
    const [{ last }] = await tx.select({ last: max(departments.sortOrder) }).from(departments).where(eq(departments.orgId, m.org.id));
    await tx.insert(departments).values({ orgId: m.org.id, ...department, sortOrder: (last ?? 0) + 1 });
    return NEW_DEPARTMENT;
  });
  if (saved.ok) revalidatePath(PAGE);
  return saved;
}

/** Renames a department or changes its cadence. Org admins only. */
export async function saveDepartment(space: string, id: string, edits: Edits): Promise<FormSaved> {
  const m = await requireSpaceAdmin(space);
  const saved = await saveForm(async (tx) => {
    const now = departmentFields(await ownDepartment(m.org.id, id, tx));
    const set = { ...now, ...toWrite(edits, now) };
    const department = named(set.name, set.cadence);
    await tx.update(departments).set(department).where(eq(departments.id, id));
    return departmentFields(department);
  });
  if (saved.ok) revalidatePath(PAGE);
  return saved;
}

/**
 * Archives (or restores) a department. Archiving only hides it from the choices for new reports;
 * existing reports and everyone's access stay as they are.
 */
export async function archiveDepartment(space: string, id: string, archived = true) {
  const m = await requireSpaceAdmin(space);
  await ownDepartment(m.org.id, id);
  await db.update(departments).set({ archivedAt: archived ? new Date() : null }).where(eq(departments.id, id));
  revalidatePath(PAGE);
}

/** Adds a member, changes their role (lead / member), or removes them with null. */
export async function setDepartmentMember(space: string, departmentId: string, userId: string, role: "lead" | "member" | null) {
  const m = await requireSpaceAdmin(space);
  await ownDepartment(m.org.id, departmentId);
  if (role === null) {
    await db.delete(departmentMembers).where(and(eq(departmentMembers.departmentId, departmentId), eq(departmentMembers.userId, userId)));
  } else {
    if (role !== "lead" && role !== "member") throw new Error("角色无效");
    const [member] = await db.select({ id: members.id }).from(members).where(and(eq(members.orgId, m.org.id), eq(members.userId, userId))).limit(1);
    if (!member) throw new Error("不是公司成员");
    await db.insert(departmentMembers).values({ departmentId, userId, role })
      .onConflictDoUpdate({ target: [departmentMembers.departmentId, departmentMembers.userId], set: { role } });
  }
  revalidatePath(PAGE);
}

/** The space's security settings; reports in the department can only be stricter than these. */
export async function saveSpaceSettings(space: string, departmentId: string, edits: Edits): Promise<FormSaved> {
  const m = await requireSpaceAdmin(space);
  const saved = await saveForm(async (tx) => {
    await ownDepartment(m.org.id, departmentId, tx);
    const [row] = await tx.select().from(spaceSettings).where(eq(spaceSettings.departmentId, departmentId));
    const now = spaceFields(row);
    const s = { ...now, ...toWrite(edits, now) };
    const level = LEVELS.find((l) => l === s.defaultMemberLevel);
    if (!level) throw new Error("等级无效");
    const values = { defaultMemberLevel: level, allowExternalShare: s.allowExternalShare === "on", allowDownload: s.allowDownload === "on", watermark: s.watermark === "on" };
    await tx.insert(spaceSettings).values({ departmentId, ...values }).onConflictDoUpdate({ target: spaceSettings.departmentId, set: values });
    return spaceFields(values);
  });
  if (saved.ok) revalidatePath(PAGE);
  return saved;
}
