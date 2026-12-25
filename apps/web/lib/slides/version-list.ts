// What the version list shows. Pure, no DB.

/** A version as the list shows it; `published`: it is on record that readers got it. */
export type VersionRow = { id: string; version: number; note: string; at: string; published: boolean };

/**
 * The newest versions with the older ones read since. Versions are numbered without gaps and never deleted, so newer
 * ones that came in between show as a gap: then the list starts over from the newest.
 */
export function joinVersions<V extends VersionRow>(newest: V[], older: V[]): V[] {
  const last = newest.at(-1)?.version ?? 0;
  const rest = older.filter((v) => v.version < last);
  return rest[0]?.version === last - 1 ? [...newest, ...rest] : newest;
}

/** Whether there are versions before the last one listed. */
export const hasEarlier = (listed: VersionRow[]) => (listed.at(-1)?.version ?? 1) > 1;
