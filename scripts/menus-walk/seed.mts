import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { deckCharts, deckValues, decks, deckVersions, departmentMembers, departments, members, orgs, users } from "../../apps/web/lib/db/schema";

const LONG = "华东与华南区域重点客户市场拓展及渠道合作伙伴联合运营管理中心（含售后服务与技术支持）";
await db.insert(users).values([{ id: "two", name: "陈晨", email: "two@example.com" }, { id: "one", name: "李华", email: "one@example.com" }, { id: "gone", name: "赵离", email: "gone@example.com", sessionVersion: 3 }]);
await db.insert(orgs).values([{ id: "o", slug: "o", name: "示例公司" }, { id: "e", slug: "e", name: "第二家公司" }]);
await db.insert(members).values([["o", "two"], ["e", "two"], ["o", "one"], ["o", "gone"]].map(([orgId, userId]) => ({ orgId, userId, role: "rep" as const })));
await db.insert(departments).values([{ id: "sales", orgId: "o", name: "销售部", sortOrder: 1 }, { id: "big", orgId: "o", name: LONG, sortOrder: 2 }]);
await db.insert(departmentMembers).values(["two", "one"].flatMap((userId) => ["sales", "big"].map((departmentId) => ({ departmentId, userId }))));
const project = (id: string, more: object) => ({ id, orgId: "o", ownerId: "two", kind: "slides" as const, title: `工程 ${id}`, lang: "zh-CN", theme: "light", markdown: "# 橱柜报价\n\n第一页的文字\n\n---\n\n# 第二页\n\n第二页的文字\n", visibility: "org" as const, ...more });
await db.insert(decks).values([project("s1", {}), project("s2", { departmentId: "sales", period: "2026-Q3" }), project("s3", { departmentId: "big", period: "2026-Q4" }), project("p1", { kind: "page", markdown: "" })]);
const [v] = await db.insert(deckVersions).values({ deckId: "p1", version: 1, markdown: "", html: "<!DOCTYPE html><html><head><title>工程 p1</title></head><body><details><summary style='display:block;height:90vh'>自由页面</summary>里面</details><p>一段文字</p></body></html>", slides: 1, slideTitles: ["工程 p1"], note: "", createdBy: "two" }).returning();

await db.update(decks).set({ currentVersionId: v.id }).where(eq(decks.id, "p1"));
await db.insert(deckValues).values({ deckId: "s1", key: "price", data: { key: "price", label: "价格", value: 10, unit: "USD", source: null, edited: null } });
await db.insert(deckCharts).values({ deckId: "s1", key: "prices", data: { key: "prices", type: "bar", title: "价格", categories: ["A"], series: [{ name: "价格", valueKeys: ["price"] }] } });
process.exit(0);
