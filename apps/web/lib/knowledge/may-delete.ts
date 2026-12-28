import type { knowledgeFiles, members } from "@/lib/db/schema";

type Member = Pick<typeof members.$inferSelect, "role" | "userId">;
type File = Pick<typeof knowledgeFiles.$inferSelect, "uploadedBy">;

/**
 * Who may delete a file of the knowledge base and the cards read from it: an admin, and whoever uploaded the file. A card
 * without a file, entered by hand or left behind by one, says nowhere for certain whose it is, so only an admin may.
 */
export const mayDelete = (member: Member | undefined, file: File | null | undefined): boolean =>
  !!member && (member.role === "admin" || file?.uploadedBy === member.userId);
