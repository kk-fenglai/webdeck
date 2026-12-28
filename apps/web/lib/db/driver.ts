/** Pure driver choice for a DATABASE_URL (no env access, no imports): Neon gets the serverless drivers, anything else node-postgres. */
export function isNeonUrl(url: string): boolean {
  return /neon\.tech|neon\.build/.test(url);
}

// What makes a statement more than a read, wherever it stands: a WITH can hold an INSERT, and a SELECT can call a function
// that writes. driver.test.ts holds this against the functions of our own that the migrations make.
const WRITES = /\b(insert|update|delete|merge|truncate|into|call|do|create|alter|drop|nextval|setval|post_to_ledger|adjust_balance)\b/i;
/** Whether a statement certainly changes nothing. In doubt it does not say so: a name or a text that looks like a write counts as one. */
export const onlyReads = (sql: string) => /^\s*(select|with)\b/i.test(sql) && !WRITES.test(sql);
