import { db } from "../../apps/web/lib/db/index";
import { decks, deckVersions, departmentMembers, departments, members, orgs, publications, spaceSettings, users } from "../../apps/web/lib/db/schema";

// one company for each browser, language and width: they save at the same time
for (const e of ["chromium", "firefox", "webkit"]) for (const lang of ["zh", "en"]) for (const width of [1440, 390]) {
  const k = `${e}-${lang}-${width}`, admin = `admin-${k}`, rep = `rep-${k}`, [dep, deck] = [`dep-${k}`, `deck-${k}`];
  await db.insert(users).values([{ id: admin, name: "新名字 admin", email: `${admin}@example.com` }, { id: rep, name: "新名字 rep", email: `${rep}@example.com` }]);
  await db.insert(orgs).values({ id: k, slug: k, name: "示例公司", brand: { companyName: "Sample Co", website: "https://sample.example" } as never, settings: { repeatNotifyMinutes: 60, defaultLang: "de" } as never });
  await db.insert(members).values([{ orgId: k, userId: admin, role: "admin" }, { orgId: k, userId: rep, role: "rep", title: "Export Manager" }]);
  await db.insert(departments).values({ id: dep, orgId: k, name: "销售部" });
  await db.insert(departmentMembers).values({ departmentId: dep, userId: rep });
  await db.insert(spaceSettings).values({ departmentId: dep, defaultMemberLevel: "view", allowExternalShare: true, allowDownload: true, watermark: false });
  await db.insert(decks).values({ id: deck, orgId: k, ownerId: rep, kind: "slides", title: "示例报价", lang: "zh-CN", theme: "light", markdown: "# 示例报价\n", departmentId: dep, visibility: "inherit" });
  await db.insert(deckVersions).values({ id: `ver-${k}`, deckId: deck, version: 1, markdown: "# 示例报价\n", html: "" });
  await db.insert(publications).values({ id: `pub-${k}`, deckId: deck, orgId: k, slug: `s-${k}`, versionId: `ver-${k}`, version: 1 });
}
process.exit(0);
