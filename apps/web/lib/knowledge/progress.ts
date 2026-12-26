import type { knowledgeFiles } from "@/lib/db/schema";

/** How far a file is on its way to product cards. `stopped`: whoever was extracting it is gone. `empty`: read to the end, and no cards in it. */
export type Stage = "queued" | "extracting" | "stopped" | "empty" | "ready" | "failed";
type FileState = Pick<typeof knowledgeFiles.$inferSelect, "status" | "cardsExtracted" | "updatedAt">;

/**
 * Extraction runs in after(), which ends without a word when the server stops or the maxDuration of the knowledge page and
 * of /api/knowledge (five minutes) is over. A minute more, and nobody is working on a file that has not moved since.
 */
const STOPPED_AFTER_MS = 6 * 60_000;

/** The one place that says how far a file is: the page, those who wait for it, and whether it may be extracted again. */
export function stageOf(f: FileState): Stage {
  const moved = Date.now() - f.updatedAt.getTime() < STOPPED_AFTER_MS;
  if (f.status === "uploaded") return moved ? "queued" : "stopped";
  if (f.status === "extracting") return moved ? "extracting" : "stopped";
  return f.status === "ready" && f.cardsExtracted === 0 ? "empty" : f.status;
}

export const stagesOf = (files: readonly (FileState & { id: string })[]) => new Map(files.map((f) => [f.id, stageOf(f)]));

export const inProgress = (stage: Stage) => stage === "queued" || stage === "extracting";

/** The same text for as long as no file has moved on, come or gone. */
export const progressMark = (stages: Map<string, Stage>) => [...stages].map((s) => s.join(" ")).sort().join("\n");
