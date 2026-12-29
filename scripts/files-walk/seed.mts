import { createHash } from "node:crypto";
import { db } from "../../apps/web/lib/db";
import { connections, connectionSecrets, decks, members, orgs, users } from "../../apps/web/lib/db/schema";
import { resource } from "../../apps/web/lib/connect/request";
import { hashUserPassword } from "../../apps/web/lib/password";
const passwordHash = await hashUserPassword("walk-password");
for (const l of ["zh", "en"] as const) for (const view of ["desktop", "phone"]) {
  const c = `${l}-${view}`;
  await db.insert(orgs).values({ id: c, name: "Kaiyue", slug: c });
  for (const who of ["lin", "boss"]) {
    await db.insert(users).values({ id: `${who}-${c}`, email: `${who}-${c}@example.com`, name: who, lang: l, passwordHash });
    await db.insert(members).values({ id: `${who}-${c}`, orgId: c, userId: `${who}-${c}`, role: "admin" });
  }
  await db.insert(decks).values({ id: `d-${c}`, orgId: c, ownerId: `lin-${c}`, title: "t" });
  await db.insert(connections).values({ id: `app-${c}`, memberId: `lin-${c}`, sessionVersion: 0, clientId: "https://claude.ai/oauth/mcp-oauth-client-metadata", app: "Claude", resource: resource() });
  await db.insert(connectionSecrets).values({ hash: createHash("sha256").update(`at_walk-${c}`).digest("hex"), connectionId: `app-${c}`, kind: "access", expiresAt: new Date(Date.now() + 3600_000) });
}
console.log("seeded"); process.exit(0);
