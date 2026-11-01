import { customAlphabet } from "nanoid";
// unambiguous alphabet (no 0/O, 1/l/I) for short links typed from a phone screen
export const shortSlug = customAlphabet("23456789abcdefghjkmnpqrstuvwxyz", 7);
export const token = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ", 32);

export function orgSlugFrom(name: string) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);
  return (base || "org") + "-" + customAlphabet("23456789abcdefghjkmnpqrstuvwxyz", 4)();
}
