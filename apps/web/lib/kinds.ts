/** Kinds that live in a department space and are governed by resolveLevel (view / download / edit / manage). */
export const spaceKind = (kind: string): boolean => kind === "report" || kind === "page";
