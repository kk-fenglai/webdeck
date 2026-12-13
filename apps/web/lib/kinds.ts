/** Kinds that live in a department space and are governed by resolveLevel (view / download / edit / manage). */
export const SPACE_KINDS = ["report", "page"] as const;
export const spaceKind = (kind: string): boolean => (SPACE_KINDS as readonly string[]).includes(kind);
