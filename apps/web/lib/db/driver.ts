/** Pure driver choice for a DATABASE_URL (no env access, no imports): Neon gets the serverless drivers, anything else node-postgres. */
export function isNeonUrl(url: string): boolean {
  return /neon\.tech|neon\.build/.test(url);
}
