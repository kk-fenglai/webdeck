type Card = { fileId: string | null; approved: boolean; createdAt: Date; updatedAt: Date };

const APPROVED = "重新抽取后，这个文件的卡片要重新审核，审核前 AI 不会引用。手工改过的内容也会丢失。确定重新抽取？";
const EDITED = "重新抽取后，这个文件的卡片里手工改过的内容会丢失。确定重新抽取？";

/**
 * What to confirm before a file is extracted again, by file id; a file whose cards nobody touched has no entry.
 * Extraction gives a card one time for both columns, so a card whose times differ was saved, or approved and unapproved,
 * since. Approving a whole file leaves updatedAt alone, but then the cards are approved.
 */
export function reextractWarnings(cards: readonly Card[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const c of cards) {
    if (!c.fileId) continue;
    if (c.approved) out.set(c.fileId, APPROVED);
    else if (c.updatedAt.getTime() !== c.createdAt.getTime() && !out.has(c.fileId)) out.set(c.fileId, EDITED);
  }
  return out;
}
