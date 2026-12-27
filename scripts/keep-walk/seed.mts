import * as XLSX from "xlsx";
import { writeFileSync } from "node:fs";
import { db } from "../../apps/web/lib/db/index";
import { knowledgeFiles, members, orgs, productCards, users } from "../../apps/web/lib/db/schema";

const f = (value: string) => ({ value });
const whole = { priceRange: f("USD 1,180"), moq: f("10"), leadTime: f("40 天") };
for (const engine of ["chromium", "firefox", "webkit"]) for (const width of [1440, 390]) for (const lang of ["zh", "en"]) {
  const k = `${engine}-${width}-${lang}`, id = (s: string) => `${s}-${k}`;
  await db.insert(orgs).values({ id: id("org"), slug: id("org"), name: "示例公司" });
  await db.insert(users).values([["admin", "王小明"], ["uploader", "李华"], ["colleague", "陈晨"]].map(([who, name]) => ({ id: id(who), name, email: `${id(who)}@example.com`, lang })));
  await db.insert(members).values(["admin", "uploader", "colleague"].map((who) => ({ orgId: id("org"), userId: id(who), role: who === "admin" ? "admin" as const : "rep" as const })));
  const file = { orgId: id("org"), kind: "csv" as const, status: "ready" as const, size: 2048, pageCount: 1 };
  await db.insert(knowledgeFiles).values([
    { ...file, id: id("own"), name: "李华的报价单.csv", uploadedBy: id("uploader"), cardsExtracted: 2 },
    { ...file, id: id("old"), name: "没记上传人的旧目录.csv", cardsExtracted: 1 },
  ]);
  const card = { orgId: id("org"), approved: false };
  await db.insert(productCards).values([
    { ...card, ...whole, id: id("c1"), fileId: id("own"), model: "K-200", name: "封边机" },
    { ...card, ...whole, id: id("c2"), fileId: id("own"), model: "K-300", name: "重型封边机" },
    { ...card, ...whole, id: id("c3"), fileId: id("old"), model: "J-10", name: "推台锯", moq: null },
    { ...card, ...whole, id: id("c4"), model: "H-1", name: "手工录入的卡片", approved: true, approvedBy: id("uploader") },
  ]);
}
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["型号", "品名", "单价(USD)", "起订量", "交期"], ["R-1", "滚轮", "12", "100", "20 天"], ["R-1", "滚轮", "10", "1000", "20 天"], ["R-1", "滚轮", "12", "100", "20 天"]]), "国内");
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["型号", "品名", "单价(USD)", "起订量", "交期"], ["R-1", "滚轮", "12", "100", "20 天"], ["R-1", "滚轮", "15", "100", "35 天"]]), "出口");
writeFileSync("/tmp/重复型号.xlsx", XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));
process.exit(0);
