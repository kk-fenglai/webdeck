/** The fields an app sent as a form; null when it is no form, or names a field twice. */
export async function formFields(req: Request): Promise<((name: string) => string | undefined) | null> {
  if (!req.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) return null;
  const fields = new URLSearchParams(await req.text());
  return new Set(fields.keys()).size === fields.size ? (name) => fields.get(name) ?? undefined : null;
}
