import { revalidatePath } from "next/cache";
import { verifyPassword } from "@/lib/crypto";
import type { decks, publications } from "@/lib/db/schema";
import type { Edits, FormSaved } from "@/lib/form-edits";
import { endOfDay, linkFields } from "@/lib/form-fields";
import { projectHref } from "@/lib/projects";
import type { PublishSettings } from "@/lib/publish";
import { isEdits, toWrite } from "@/lib/save-form";
import { publishReportAs, PublishRefused } from "@/lib/slides/publishing";
import type { Membership } from "@/lib/tenant";

/** The link's settings that were changed in the dialog, checked against the link as it is now. */
async function changes(edits: Edits, link: typeof publications.$inferSelect | null): Promise<PublishSettings> {
  const typed = isEdits(edits) ? edits.password?.now : undefined;
  // an earlier try did set this password and only its answer was lost
  const there = !!typed && !!link?.passwordHash && (await verifyPassword(typed, link.passwordHash));
  const set = toWrite(there ? Object.fromEntries(Object.entries(edits).filter(([name]) => name !== "password")) : edits, linkFields(link));
  return {
    ...("password" in set ? (set.password ? { password: set.password } : { clearPassword: true }) : {}),
    ...("expiresAt" in set ? { expiresAt: endOfDay(set.expiresAt) } : {}),
    ...("requireEmail" in set ? { requireEmail: set.requireEmail === "on" } : {}),
  };
}

/** Publishes from the publish dialog. An editor's dialog has no settings, and none of theirs are taken (publishReportAs). */
export async function publishFromForm(m: Membership, deck: typeof decks.$inferSelect, edits: Edits, mark?: string): Promise<FormSaved> {
  const path = projectHref(deck);
  try {
    const { pub, outcome } = await publishReportAs(m.user.id, m.org, deck, (link) => changes(edits, link), mark);
    revalidatePath(path);
    return { ok: true, fields: linkFields(pub), to: `${path}?tab=publish&published=${outcome === "new" ? "1" : outcome}` };
  } catch (e) {
    // the dialog has to show what it is about to publish
    if (e instanceof PublishRefused) revalidatePath(path);
    throw e;
  }
}
