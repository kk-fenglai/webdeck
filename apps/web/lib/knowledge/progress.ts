import type { knowledgeFiles } from "@/lib/db/schema";

/** How far a file is on its way to product cards. `stopped`: whoever was extracting it is gone. `empty`: read to the end, and no cards in it. */
export type Stage = "queued" | "extracting" | "stopped" | "empty" | "ready" | "failed";
type FileState = Pick<typeof knowledgeFiles.$inferSelect, "id" | "status" | "cardsExtracted" | "createdAt" | "updatedAt">;

/**
 * Extraction runs in after(), which ends without a word when the server stops or the knowledge page's maxDuration (five
 * minutes) is over. A minute more, and nobody is working on a file that has not moved since.
 */
const STOPPED_AFTER_MS = 6 * 60_000;

/** The one place that says how far each file is, by its id; the page and those who wait for it both ask here. */
export function stagesOf(files: readonly FileState[], now = Date.now()): Map<string, Stage> {
  const moved = (f: FileState) => now - f.updatedAt.getTime() < STOPPED_AFTER_MS;
  // files sent together are read in the order they were added, so one that waits is fine while it or one before it moves
  const lineMoves = (f: FileState) => files.some((g) => g.createdAt <= f.createdAt && moved(g));
  return new Map(files.map((f) => [f.id,
    f.status === "uploaded" ? (lineMoves(f) ? "queued" : "stopped")
      : f.status === "extracting" ? (moved(f) ? "extracting" : "stopped")
      : f.status === "ready" && f.cardsExtracted === 0 ? "empty"
      : f.status]));
}

export const inProgress = (stage: Stage) => stage === "queued" || stage === "extracting";

/** The same text for as long as no file has moved on, come or gone. */
export const progressMark = (stages: Map<string, Stage>) => [...stages].map((s) => s.join(" ")).sort().join("\n");
