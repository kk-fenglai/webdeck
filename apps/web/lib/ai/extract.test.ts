import "../connector/test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { extractContent } from "../extract/text";
import { cardsFromTables } from "./extract";

const cards = async (csv: string) => cardsFromTables((await extractContent(new TextEncoder().encode(csv), "报价单.csv")).pages);

test("an uploaded price list gives one card per row, each value from its own column", async () => {
  const got = await cards("报价单 2026\n型号,品名,价格,MOQ,交期,认证,功率\nK-200,封边机,USD 1180 FOB Ningbo,,40 天,\"CE, ISO 9001\",3 kW\nK-300,重型封边机,USD 2360 FOB Ningbo,5 台,55 天,CE,5 kW\n");
  assert.deepEqual(got.map((c) => c.model), ["K-200", "K-300"]);
  const [k200, k300] = got;
  assert.equal(k200.name, "封边机");
  assert.equal(k200.priceRange?.value, "USD 1180 FOB Ningbo");
  assert.equal(k200.moq, null);
  assert.equal(k200.leadTime?.value, "40 天");
  assert.deepEqual(k200.certs?.value, ["CE", "ISO 9001"]);
  assert.deepEqual(k200.specs.map((s) => [s.key, s.value]), [["功率", "3 kW"]]);
  assert.equal(k300.moq?.value, "5 台");
});

test("a line break inside a cell neither ends the row nor starts a card", async () => {
  const got = await cards('Model,Name,"Price\n(USD)",MOQ\nK-200,"Edge\nbander",1180,10 sets\n');
  assert.deepEqual(got.map((c) => [c.model, c.name, c.moq?.value]), [["K-200", "Edge bander", "10 sets"]]);
  assert.match(got[0].priceRange!.value, /^1180/);
});

test("a table without a model column gives no cards", async () => {
  assert.deepEqual(await cards("品名,价格\n封边机,1180\n"), []);
});
