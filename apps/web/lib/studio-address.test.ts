// A window or a notice that the address asked for is over once it is closed or seen: neither loading the page again nor
// going back brings it up. The real studios, in the tab of ./test-studio.
import { openTab, type Kind } from "./test-studio";
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const has = (kind: Kind) => (kind === "slides" ? { markdown: "# 封面\n" } : { versionId: "v1" });
const PUBLISH: Record<Kind, string> = { slides: "Publish & share", page: "Publish" };
const at = (kind: Kind, search: string) => `/${kind === "slides" ? "slides" : "pages"}/d1${search}`;

for (const kind of ["slides", "page"] as const) {
  test(`${kind}: a window the address opened stays closed after a reload, a new reading of the page, and going away and back`, async () => {
    const tab = await openTab(kind, has(kind), { search: "?tab=publish&from=mail" });
    assert.equal(tab.window(), PUBLISH[kind]);
    await tab.closeWindow();
    assert.deepEqual([tab.window(), tab.search(), tab.entries()], [null, "?from=mail", 1]);
    await tab.does(() => tab.router.refresh());
    assert.equal(tab.window(), null);
    await tab.leave();
    await tab.comeBack();
    assert.equal(tab.window(), null, "the router still has the page as the old address asked for it");
    await tab.reload();
    assert.equal(tab.window(), null);
  });

  test(`${kind}: published, then closed: nothing of it comes back`, async () => {
    const tab = await openTab(kind, has(kind));
    await tab.does(() => tab.router.push(at(kind, "?tab=publish&published=1")));
    assert.equal(tab.window(), PUBLISH[kind]);
    assert.doesNotMatch(tab.search(), /published/, "said once");
    await tab.closeWindow();
    if (kind === "slides") assert.match(tab.text(), /Published/);
    assert.deepEqual([tab.search(), tab.entries()], ["", 2]);
    await tab.reload();
    assert.equal(tab.window(), null);
    assert.doesNotMatch(tab.text(), /Published/);
  });

  if (kind === "slides") test("slides: updated an expired link, then closed: no Published notice appears", async () => {
    const tab = await openTab("slides", has("slides"));
    await tab.does(() => tab.router.push(at("slides", "?tab=publish&published=expired")));
    assert.equal(tab.window(), PUBLISH.slides);
    assert.doesNotMatch(tab.search(), /published/, "said once");
    await tab.closeWindow();
    assert.doesNotMatch(tab.text(), /Published/);
    assert.equal(tab.search(), "");
  });

  test(`${kind}: why a form was refused is said once, and not when the window is opened again`, async () => {
    const tab = await openTab(kind, has(kind), { search: "?tab=publish&error=forbidden" });
    const said = tab.text().match(/permission[^.]*/i)?.[0];
    assert.ok(said, tab.text());
    await tab.does(() => tab.router.refresh());
    assert.ok(tab.text().includes(said), "still there while it is being read");
    await tab.closeWindow();
    await tab.press("Publish");
    assert.equal(tab.window(), PUBLISH[kind]);
    assert.ok(!tab.text().includes(said));
  });

  test(`${kind}: closing one window does not close or open another, and the Back button closes the one the address opened`, async () => {
    const tab = await openTab(kind, has(kind), { search: "?tab=publish" });
    await tab.closeWindow();
    await tab.press("Publish");
    assert.equal(tab.window(), PUBLISH[kind]);
    await tab.does(() => tab.router.refresh());
    assert.equal(tab.window(), PUBLISH[kind]);
    await tab.closeWindow();
    await tab.does(() => tab.router.push(at(kind, "?tab=versions")));
    assert.match(tab.window()!, /Versions/);
    await tab.back();
    assert.equal(tab.window(), null);
  });

  test(`${kind}: the links in reminder mails open the readers, also after a window was closed`, async () => {
    const tab = await openTab(kind, has(kind), { search: "?tab=analytics" });
    assert.match(tab.text(), /READERS/);
    await tab.press("Publish");
    await tab.closeWindow();
    assert.equal(tab.search(), "?tab=analytics");
    await tab.reload();
    assert.match(tab.text(), /READERS/);
  });
}

test("slides: an old link to the styles, and one that says a version was restored", async () => {
  const tab = await openTab("slides", has("slides"), { search: "?pick=vault&restored=3" });
  assert.equal(tab.window(), "Try another style");
  assert.equal(tab.search(), "?pick=vault");
  await tab.closeWindow();
  assert.match(tab.text(), /3/);
  assert.equal(tab.search(), "");
});

test("one place reads a studio's address and keeps which window is open; a second one would not take it out of the address", () => {
  const web = fileURLToPath(new URL("..", import.meta.url));
  const files = ["app", "components", "lib"].flatMap((dir) => readdirSync(`${web}${dir}`, { recursive: true, encoding: "utf8" }).map((f) => `${dir}/${f}`))
    .filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".test.ts"));
  const using = (what: RegExp) => files.filter((f) => what.test(readFileSync(web + f, "utf8"))).sort();
  assert.deepEqual(using(/\bresolveStudioQuery\b/), ["components/studio/use-studio-address.ts", "lib/studio-kinds.ts"]);
  assert.deepEqual(using(/useState<DialogKey/), ["components/studio/use-studio-address.ts"]);
});
