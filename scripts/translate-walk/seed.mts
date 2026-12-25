import { db } from "../../apps/web/lib/db";
import { decks, members, orgs, users } from "../../apps/web/lib/db/schema";

const TEXT = {
  zh: "# 保温杯报价\n\n500 ml 不锈钢真空保温杯，每件 US$1.20 起\n\n---\n\n## 起订量和交期\n\n- 起订量 500 件，混色每色不少于 100 件\n- 收到定金后 30 天发货\n- 外箱尺寸 520mm*390mm*280mm，每箱 24 件\n\n---\n\n## 价格表\n\n| 数量 | 单价 |\n| --- | --- |\n| 500 件以上 | US$1.45 |\n| 3000 件以上 | US$1.20 |\n\n---\n\n## 付款\n\n30% 定金，70% 见提单副本付清。认证文件见 [资料页](https://example.com/certs)\n\n???\n先讲交期，大约 2 分钟\n",
  en: "# Vacuum bottle offer\n\nStainless steel vacuum bottle, 500 ml, from US$1.20 each\n\n---\n\n## MOQ and lead time\n\n- MOQ 500 pcs, at least 100 pcs per color\n- Ships 30 days after the deposit\n- Carton size 520mm*390mm*280mm, 24 pcs per carton\n\n---\n\n## Prices\n\n| Quantity | Unit price |\n| --- | --- |\n| 500 pcs and up | US$1.45 |\n| 3000 pcs and up | US$1.20 |\n\n---\n\n## Payment\n\n30% deposit, 70% against a copy of the B/L. Certificates are on the [documents page](https://example.com/certs)\n\n???\nStart with lead time, about 2 minutes\n",
};

await db.insert(users).values({ id: "a", email: "test@example.com", name: "Test" });
await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
await db.insert(members).values({ orgId: "org", userId: "a", role: "admin" });
for (const browser of ["chromium", "firefox", "webkit"]) for (const l of ["zh", "en"] as const) for (const view of ["desktop", "phone"])
  await db.insert(decks).values({ id: `${browser}-${l}-${view}`, orgId: "org", ownerId: "a", kind: "slides", title: l === "zh" ? "保温杯报价" : "Vacuum bottle offer", lang: l === "zh" ? "zh-CN" : "en", theme: "vault", markdown: TEXT[l] });
console.log("seeded"); process.exit(0);
