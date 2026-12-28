import { db } from "../../apps/web/lib/db";
import { members, orgs, users } from "../../apps/web/lib/db/schema";
for (const l of ["zh", "en"]) for (const view of ["desktop", "phone"]) for (const who of ["me", "other"]) {
  const id = `${who}-${l}-${view}`;
  await db.insert(users).values({ id, email: `${id}@example.com`, name: "Test", lang: l });
  await db.insert(orgs).values({ id, name: "Kaiyue", slug: id });
  await db.insert(members).values({ orgId: id, userId: id, role: "admin" });
}
console.log("seeded"); process.exit(0);
