// Pure helper for slides: checking chat attachments.

/** Attachment ids the caller sent that are not linked to this report. */
export function unlinkedAttachments(ids: string[], linked: Iterable<string>): string[] {
  const ok = new Set(linked);
  return ids.filter((id) => !ok.has(id));
}
