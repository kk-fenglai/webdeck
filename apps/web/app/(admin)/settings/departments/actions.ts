"use server";
import { revalidatePath } from "next/cache";
import { and, eq, max } from "drizzle-orm";
import { db } from "@/lib/db";
import { departmentMembers, departments, members, spaceSettings } from "@/lib/db/schema";
import { requireSpaceAdmin } from "@/lib/tenant";
import { LEVELS } from "@/lib/slides/sharing";
import type { SpaceSettings } from "@/lib/slides/types";

type Cadence = "weekly" | "monthly" | "quarterly";
const CADENCES: Cadence[] = ["weekly", "monthly", "quarterly"];
const PAGE = "/settings/departments";

/** The department when it belongs to the admin's org; throws otherwise. */
async function ownDepartment(orgId: string, id: string) {
  const [d] = await db.select().from(departments).where(and(eq(departments.id, id), eq(departments.orgId, orgId))).limit(1);
  if (!d) throw new Error("部门不存在");
  return d;
}

/** Creates a department, or renames it / changes its cadence. Org admins only. */
export async function saveDepartment(space: string, input: { id?: string; name: string; cadence: Cadence }) {
  const m = await requireSpaceAdmin(space);
  const name = input.name.trim().slice(0, 60);
  if (!name || !CADENCES.includes(input.cadence)) throw new Error("部门名称或周期无效");
  if (input.id) {
    await ownDepartment(m.org.id, input.id);
    await db.update(departments).set({ name, cadence: input.cadence }).where(eq(departments.id, input.id));
  } else {
    const [{ last }] = await db.select({ last: max(departments.sortOrder) }).from(departments).where(eq(departments.orgId, m.org.id));
    await db.insert(departments).values({ orgId: m.org.id, name, cadence: input.cadence, sortOrder: (last ?? 0) + 1 });
  }
  revalidatePath(PAGE);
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
export async function saveSpaceSettings(space: string, departmentId: string, input: SpaceSettings) {
  const m = await requireSpaceAdmin(space);
  await ownDepartment(m.org.id, departmentId);
  if (!LEVELS.includes(input.defaultMemberLevel)) throw new Error("等级无效");
  const values = {
    defaultMemberLevel: input.defaultMemberLevel,
    allowExternalShare: !!input.allowExternalShare,
    allowDownload: !!input.allowDownload,
    watermark: !!input.watermark,
  };
  await db.insert(spaceSettings).values({ departmentId, ...values }).onConflictDoUpdate({ target: spaceSettings.departmentId, set: values });
  revalidatePath(PAGE);
}
