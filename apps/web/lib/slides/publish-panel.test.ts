import test from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL ??= "postgres://test:test@localhost:5432/test";
process.env.AUTH_SECRET ??= "test-secret";

const textOf = (node: unknown): string => {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(" ");
  const props = (node as { props?: { children?: unknown } } | null)?.props;
  return props ? textOf(props.children) : "";
};

test("PublishPanel never exposes internal version numbers (第 N 版 / vN) in zh or en", async () => {
  const { actAs } = await import("../test-session");
  const { PublishPanel } = await import("../../app/(studio)/slides/[id]/publish-panel");
  const now = new Date("2026-12-27T08:00:00Z");
  const deck = { id: "d1", orgId: "o1", ownerId: "u1", kind: "slides", title: "Demo", lang: "zh", theme: "vault", markdown: "# Hi", customerName: null, customerCountry: null, departmentId: null, period: null, submittedAt: null, currentVersionId: "v3", visibility: "private", lockedBy: null, lockedUntil: null, createdAt: now, updatedAt: now } as never;
  const pub = { id: "p1", deckId: "d1", orgId: "o1", slug: "demo123", versionId: "v3", version: 3, passwordHash: null, requireEmail: false, expiresAt: null, revokedAt: null, publishedAt: now, updatedAt: now } as never;

  for (const lang of ["zh", "en"] as const) {
    for (const published of [undefined, "1", "updated", "same"] as const) {
      const { value } = await actAs("u1", () => PublishPanel({
        deck, pub, outdated: false, placeholders: { total: 0, pages: [] }, published,
        actions: { publish: async () => ({ ok: true as const }), save: async () => ({ ok: true as const }), revoke: async () => {} } as never,
        canManage: true,
      }), { cookies: { tz: "Asia/Shanghai", lang } });
      const text = textOf(value);
      assert.doesNotMatch(text, /第\s*\d+\s*版/, `zh version leaked (${lang}, published=${published}): ${text}`);
      assert.doesNotMatch(text, /\bv\d+\b/, `en version leaked (${lang}, published=${published}): ${text}`);
      assert.match(text, lang === "zh" ? /发布于/ : /Published/);
    }
  }
});
