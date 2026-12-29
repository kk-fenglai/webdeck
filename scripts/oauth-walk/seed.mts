import { db } from "../../apps/web/lib/db";
import { members, orgs, users } from "../../apps/web/lib/db/schema";
import { hashUserPassword } from "../../apps/web/lib/password";
const passwordHash = await hashUserPassword("walk-password");
for (const l of ["zh", "en"]) for (const view of ["desktop", "phone"]) {
  const id = `lin-${l}-${view}`;
  await db.insert(users).values({ id, email: `${id}@example.com`, name: "Lin", lang: l as "zh", passwordHash });
  await db.insert(orgs).values({ id, name: "Kaiyue", slug: id });
  await db.insert(members).values({ orgId: id, userId: id, role: "admin" });
}
console.log("seeded"); process.exit(0);
