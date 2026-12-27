import { db } from "../../apps/web/lib/db/index";
import { deckPermissions, decks, departmentMembers, departments, members, orgs, users } from "../../apps/web/lib/db/schema";

const LONG_NAME = "一位名字特别特别长的同事 Bartholomew Montgomery-Featherstonehaugh", LONG_DEPARTMENT = "华东与华南区域重点客户市场拓展及渠道合作伙伴联合运营管理中心（含售后服务与技术支持）";
const people = [["admin", "王小明"], ["rep", "陈晨"], ["li", "李华"], ["long", LONG_NAME], ["nameless", null], ["gone", "赵离"], ["ghost", null], ["alone", "新来的"]] as const;
await db.insert(users).values(people.map(([id, name]) => ({ id, name, email: `${id}@example.com` })));
await db.insert(orgs).values([{ id: "o", slug: "o", name: "示例公司" }, { id: "e", slug: "e", name: "空的公司" }]);
await db.insert(members).values(people.filter(([id]) => id !== "gone" && id !== "ghost").map(([id]) => ({ orgId: id === "alone" ? "e" : "o", userId: id, role: id === "admin" ? "admin" as const : "rep" as const })));
await db.insert(departments).values([{ id: "sales", orgId: "o", name: "销售部", sortOrder: 1 }, { id: "big", orgId: "o", name: LONG_DEPARTMENT, sortOrder: 2 }]);
await db.insert(departmentMembers).values(["sales", "big"].map((departmentId) => ({ departmentId, userId: "rep" })));
type Row = Partial<typeof decks.$inferInsert> & { id: string; to?: ["user" | "department" | "role", string][] };
const rows: Row[] = [
  { id: "added", to: [["user", "rep"], ["department", "sales"]] }, { id: "filed", departmentId: "sales", visibility: "inherit", period: "2026-Q3" },
  { id: "role", to: [["role", "rep"]] }, { id: "org", visibility: "org" }, { id: "secret" }, { id: "own", ownerId: "rep", departmentId: "sales", period: "2026-Q3" }, { id: "boss", ownerId: "admin" },
  { id: "longname", ownerId: "long", visibility: "org" }, { id: "longdept", to: [["department", "big"]] }, { id: "longboth", ownerId: "long", departmentId: "big", visibility: "inherit" },
  { id: "nameless", ownerId: "nameless", visibility: "org" }, { id: "gone", ownerId: "gone", visibility: "org" }, { id: "ghost", ownerId: "ghost", visibility: "org" },
];
await db.insert(decks).values(rows.map(({ to: _, ...r }, i) => ({ orgId: "o", ownerId: "li", kind: "slides" as const, title: `工程 ${r.id}`, lang: "zh-CN", theme: "light", markdown: `# 工程 ${r.id}\n`, visibility: "private" as const, updatedAt: new Date(Date.now() - i * 3_600_000), ...r })));
await db.insert(deckPermissions).values(rows.flatMap((r) => (r.to ?? []).map(([principalKind, principalId]) => ({ deckId: r.id, principalKind, principalId, level: "view" as const }))));
process.exit(0);
