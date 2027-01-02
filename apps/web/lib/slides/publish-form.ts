import { revalidatePath } from "next/cache";
import { verifyPassword } from "@/lib/crypto";
import type { decks, publications } from "@/lib/db/schema";
import type { Edits, FormSaved } from "@/lib/form-edits";
import { UserError } from "@/lib/errors";
import { endOfDay, linkFields } from "@/lib/form-fields";
import { closedReason } from "@/lib/gate";
import { msg } from "@/lib/i18n/errors";
import { getTimeZone } from "@/lib/i18n/server";
import { parseTimeZone } from "@/lib/i18n/time-zone";
import { projectHref } from "@/lib/projects";
import type { PublishSettings } from "@/lib/publish";
import { FieldError, isEdits, toWrite } from "@/lib/save-form";
import { publishReportAs, PublishRefused, saveLinkAs } from "@/lib/slides/publishing";
import type { Membership } from "@/lib/tenant";

/** The link's settings that were changed in the dialog, checked against the link as it is now. */
async function changes(edits: Edits, link: typeof publications.$inferSelect | null, timeZone: string): Promise<PublishSettings> {
  const typed = isEdits(edits) ? edits.password?.now : undefined;
  // an earlier try did set this password and only its answer was lost
  const there = !!typed && !!link?.passwordHash && (await verifyPassword(typed, link.passwordHash));
  const set = toWrite(there ? Object.fromEntries(Object.entries(edits).filter(([name]) => name !== "password")) : edits, linkFields(link, timeZone));
  const expiresAt = set.expiresAt ? endOfDay(set.expiresAt, timeZone) : null;
  if (set.expiresAt && !expiresAt) throw new UserError(msg("content.invalid"));
  if (expiresAt && closedReason({ revokedAt: null, expiresAt }) === "expired") throw new FieldError("expiresAt", msg("expiry.past"));
  return {
    ...("password" in set ? (set.password ? { password: set.password } : { clearPassword: true }) : {}),
    ...("expiresAt" in set ? { expiresAt } : {}),
    ...("requireEmail" in set ? { requireEmail: set.requireEmail === "on" } : {}),
  };
}

/**
 * Runs what a form of the publish dialog asks for. `shownIn` is the time zone the dialog was written in, which is not
 * where the person is now when they travelled meanwhile. The page is written again with the answer, in the zone they are in now.
 */
async function answerDialog(deck: typeof decks.$inferSelect, shownIn: string, run: (timeZone: string) => Promise<{ pub: typeof publications.$inferSelect; to?: string }>): Promise<FormSaved> {
  const timeZone = parseTimeZone(shownIn);
  if (!timeZone) throw new UserError(msg("form.outdated"));
  try {
    const { pub, to } = await run(timeZone);
    revalidatePath(projectHref(deck));
    return { ok: true, fields: linkFields(pub, await getTimeZone()), to };
  } catch (e) {
    // the dialog has to show what it is about to publish
    if (e instanceof PublishRefused) revalidatePath(projectHref(deck));
    throw e;
  }
}

/** Publishes from the publish dialog. An editor's dialog has no settings, and none of theirs are taken (publishReportAs). */
export const publishFromForm = (m: Membership, deck: typeof decks.$inferSelect, edits: Edits, shownIn: string, mark?: string) => answerDialog(deck, shownIn, async (timeZone) => {
  const { pub, outcome } = await publishReportAs(m.user.id, m.org, deck, (link) => changes(edits, link, timeZone), mark);
  const status = closedReason(pub) === "expired"
    ? (outcome === "same" ? "same" : "expired")
    : (outcome === "new" ? "1" : outcome);
  return { pub, to: `${projectHref(deck)}?tab=publish&published=${status}` };
});

/** Saves the link's settings from the publish dialog, and publishes nothing. */
export const saveLinkFromForm = (m: Membership, deck: typeof decks.$inferSelect, edits: Edits, shownIn: string) => answerDialog(deck, shownIn, async (timeZone) => (
  { pub: await saveLinkAs(m.user.id, m.org, deck, (link) => changes(edits, link, timeZone)) }));
