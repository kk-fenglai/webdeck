import { db } from "../../apps/web/lib/db/index";
import { departments, members, orgs, users } from "../../apps/web/lib/db/schema";
import { hashUserPassword } from "../../apps/web/lib/password";

const passwordHash = await hashUserPassword("test1234");
await db.insert(orgs).values({ id: "o", slug: "o", name: "示例公司" });
await db.insert(departments).values([{ id: "sales", orgId: "o", name: "销售部", sortOrder: 1 }, { id: "gone", orgId: "o", name: "市场部", sortOrder: 2 }]);
for (const engine of ["chromium", "firefox", "webkit"]) for (const lang of ["zh", "en"]) for (const width of [1440, 390, 360]) for (const kind of ["dept", "solo"]) {
  const id = `${engine}-${lang}-${width}-${kind}`;
  await db.insert(users).values({ id, name: "陈晨", email: `${id}@example.com`, passwordHash });
  if (kind === "solo") await db.insert(orgs).values({ id, slug: id, name: "陈晨", settings: { personalOf: id } });
  await db.insert(members).values({ orgId: kind === "solo" ? id : "o", userId: id, role: "admin" });
}
process.exit(0);
