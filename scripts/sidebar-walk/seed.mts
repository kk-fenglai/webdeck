import { db } from "../../apps/web/lib/db/index";
import { decks, members, orgs, users } from "../../apps/web/lib/db/schema";

const people = [["admin", "王小明"], ["member", "李华"], ["long", "一位名字特别特别长的同事 Bartholomew Montgomery-Featherstonehaugh"]] as const;
await db.insert(users).values(people.map(([id, name]) => ({ id, name, email: `${id}@example.com` })));
await db.insert(orgs).values({ id: "o", slug: "o", name: "示例公司" });
await db.insert(members).values(people.map(([id]) => ({ orgId: "o", userId: id, role: id === "admin" ? "admin" as const : "member" as const })));
await db.insert(decks).values(people.map(([id, name]) => ({ id: `d-${id}`, orgId: "o", ownerId: id, kind: "slides" as const, title: `${name.slice(0, 3)}的汇报`, lang: "zh-CN", theme: "light", markdown: "# 季度汇报\n", visibility: "org" as const })));
process.exit(0);
