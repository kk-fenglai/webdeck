import { revalidatePath } from "next/cache";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { decks, departments } from "@/lib/db/schema";
import { UserError } from "@/lib/errors";
import type { Edits, Fields, FormSaved } from "@/lib/form-edits";
import { msg } from "@/lib/i18n/errors";
import { nameByPerson } from "@/lib/project-name";
import { recordEdit } from "@/lib/project-activity";
import { projectHref } from "@/lib/projects";
import { isEdits, saveForm, toWrite } from "@/lib/save-form";
import { forgetInternal } from "@/lib/slides/internal-choice";
import { requireLevel } from "@/lib/slides/permissions";
import type { Membership } from "@/lib/tenant";

type Deck = typeof decks.$inferSelect;

/**
 * Saves the info dialog of slides or a free page, `fieldsOf` being the fields it has. The caller has checked that the
 * person may edit; where the project is filed decides who sees it, so changing that takes 可管理.
 */
export async function saveInfo(m: Membership, deck: Deck, edits: Edits, fieldsOf: (d: Deck) => Fields): Promise<FormSaved> {
  const moves = isEdits(edits) && ("departmentId" in edits || "period" in edits);
  if (moves) {
    await requireLevel(m.user.id, m.org.id, deck, "manage");
    const to = "departmentId" in edits ? edits.departmentId.now : deck.departmentId;
    if (to) {
      const [dept] = await db.select({ id: departments.id }).from(departments).where(and(eq(departments.id, to), eq(departments.orgId, m.org.id), isNull(departments.archivedAt))).limit(1);
      if (!dept) throw new UserError(msg("department.missing"));
    }
  }
  const saved = await saveForm(async (tx) => {
    const [fresh] = await tx.select().from(decks).where(eq(decks.id, deck.id)).for("update");
    if (!fresh) throw new UserError(msg(deck.kind === "page" ? "page.missing" : "slides.missing"));
    const set = toWrite(edits, fieldsOf(fresh));
    const title = "title" in set ? set.title.trim().slice(0, 120) : fresh.title;
    if (!title) throw new UserError(msg("project.name"));
    const departmentId = ("departmentId" in set ? set.departmentId : fresh.departmentId) || null;
    const period = departmentId ? ("period" in set ? set.period.trim().slice(0, 32) : fresh.period) || null : null;
    if (moves && deck.kind !== "page" && departmentId && !period) throw new UserError(msg("department.period"));
    const customer = (k: "customerName" | "customerCountry") => (k in set ? set[k].trim().slice(0, 120) || null : fresh[k]);
    // `set` leaves out a name the project already has, which is the person's choice all the same
    if ("title" in edits) await nameByPerson(tx, deck.id, title);
    const [now] = await tx.update(decks).set({ departmentId, period, customerName: customer("customerName"), customerCountry: customer("customerCountry"), updatedAt: new Date() }).where(eq(decks.id, deck.id)).returning();
    if (departmentId !== fresh.departmentId) await forgetInternal(deck.id, tx);
    return fieldsOf(now);
  });
  if (saved.ok) {
    await recordEdit(m.user.id, deck.id);
    revalidatePath(projectHref(deck));
    revalidatePath("/home");
  }
  return saved;
}
