// The menus that drop from a button, all three by the same rules: a press outside, in the preview too, or Esc closes them.
// Not a browser: see test-studio.ts.
import { openTab, type Tab } from "../test-studio";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement, Fragment } from "react";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { AppSidebar } from "@/components/shell/app-sidebar";
import { MoreMenu } from "@/components/studio/more-menu";

const sidebar = () => createElement(PathnameContext.Provider, { value: "/home" }, createElement(AppSidebar, {
  space: "s", spaces: [{ id: "s", name: "Sample", personal: false }, { id: "p", name: "Ann's own", personal: true }], user: { name: "Ann", email: "ann@example.com", role: "member" }, logout() {},
}));
const MENUS = [
  { name: "the spaces", button: "Allpage Sample", item: "Ann's ownPersonal space", first: "Ann's ownPersonal space", screen: sidebar },
  { name: "the account", button: "AAnnSales rep", item: "Sign out", first: "My account", screen: sidebar },
  { name: "More", button: "More", item: "Rename", first: "Rename", screen: () => createElement(MoreMenu, { items: [{ key: "rename", label: "Rename", onSelect() {} }] }) },
];
type Heard = { heard: Map<string, Set<(e: object) => void>>; activeElement: unknown; documentElement: { hasAttribute(name: string): boolean }; all(): { tagName: string; textContent: string; props: Record<string, unknown> }[] };
const page = () => document as unknown as Heard;
type El = NonNullable<ReturnType<Tab["element"]>>;
/** The focus goes to `to`: at once inside the page; into a frame only the window hears it go, and Firefox says where a moment later. */
const focusGoes = (tab: Tab, to: El, into: "page" | "frame" | "another window" = "page") => tab.does(async () => {
  if (into !== "another window") tab.focus(into === "page" ? to : bodyOf(to));
  if (into === "page") [...(page().heard.get("focusin") ?? [])].forEach((f) => f({ target: to }));
  else window.dispatchEvent(new Event("blur"));
  tab.focus(to);
  await new Promise((r) => setTimeout(r, 5));
});
const bodyOf = (n: El): El => (n.parentNode ? bodyOf(n.parentNode) : n);

for (const menu of MENUS) {
  const open = async () => {
    const tab = await openTab("slides", {}, { screen: async () => createElement(Fragment, null, menu.screen(), createElement("button", null, "Elsewhere"), createElement("iframe", { title: "preview" })) });
    const hears = (type: string, e: object) => tab.does(() => [...(page().heard.get(type) ?? [])].forEach((f) => f(e)));
    const isOpen = () => tab.attr(menu.button, "aria-expanded") as unknown as boolean;
    await tab.press(menu.button);
    assert.ok(isOpen() && tab.text().includes(menu.item));
    return { tab, isOpen, hears, esc: (more = {}) => hears("keydown", { key: "Escape", isComposing: false, ...more }) };
  };

  test(`${menu.name}: a press anywhere outside closes the menu, one inside does not`, async () => {
    const { tab, isOpen, hears } = await open();
    await hears("pointerdown", { target: tab.element(menu.item) });
    assert.ok(isOpen(), "the item can still be chosen");
    await hears("pointerdown", { target: tab.element(menu.button) });
    assert.ok(isOpen(), "the button closes it by its own click");
    await hears("pointerdown", { target: {} });
    assert.ok(!isOpen());
    assert.ok(!tab.text().includes(menu.item));
  });

  test(`${menu.name}: Esc closes the menu and goes back to its button`, async () => {
    const { tab, isOpen, hears, esc } = await open();
    tab.focus(null);
    await hears("keydown", { key: "a", isComposing: false });
    await esc({ isComposing: true });
    assert.ok(isOpen(), "Esc that gives up a word being composed is not for the menu");
    await esc();
    assert.ok(!isOpen());
    assert.ok(page().activeElement === tab.element(menu.button), "the button has the focus again");
  });

  test(`${menu.name}: the menu closes when the focus goes elsewhere in the page or into the preview, and the focus stays there`, async () => {
    for (const into of ["page", "frame"] as const) {
      const { tab, isOpen } = await open(), to = into === "page" ? tab.element("Elsewhere")! : tab.frames()[0];
      await focusGoes(tab, tab.element(menu.item)!);
      await focusGoes(tab, to, into);
      assert.deepEqual([isOpen(), page().documentElement.hasAttribute("data-menu-open")], [false, false], into);
      assert.ok(page().activeElement === to, `${into}: only Esc goes back to the button`);
      await tab.leave();
    }
  });

  test(`${menu.name}: the menu stays while the focus is in it, on nothing, or waits for the person to come back from another window`, async () => {
    const { tab, isOpen } = await open(), item = tab.element(menu.item)!;
    await focusGoes(tab, tab.element(menu.button)!);
    await focusGoes(tab, item);
    assert.ok(isOpen(), "from the button to an item");
    await focusGoes(tab, item, "another window");
    await focusGoes(tab, item);
    assert.ok(isOpen(), "to another window and back");
    await focusGoes(tab, bodyOf(item));
    await focusGoes(tab, bodyOf(item), "another window");
    assert.ok(isOpen(), "a press on plain words, a button that went grey, and Safari, where a pressed button takes no focus");
  });

  test(`${menu.name}: the next thing after the button, by Tab, is the menu's first item`, async () => {
    const { tab } = await open(), stops = bodyOf(tab.element(menu.item)!).all().filter((n) => ["A", "BUTTON"].includes(n.tagName) && !n.props.disabled);
    assert.equal(stops[stops.indexOf(tab.element(menu.button)!) + 1]?.textContent, menu.first);
  });

  test(`${menu.name}: the page is marked while the menu is open, and only then`, async () => {
    const { isOpen, hears } = await open(), marked = () => page().documentElement.hasAttribute("data-menu-open");
    assert.ok(marked());
    await hears("pointerdown", { target: {} });
    assert.deepEqual([isOpen(), marked()], [false, false]);
  });
}

// A press in a frame is not heard outside it, and "pointer-events: none" on a frame does not help on a phone's Safari.
test("on a page with an open menu a clear sheet lies over the preview of both studios, and over nothing that can be pressed", async () => {
  assert.match(readFileSync(new URL("../../app/globals.css", import.meta.url), "utf8"), /html\[data-menu-open\] \.preview-box::after \{ content: ""; position: absolute; inset: 0; \}/);
  for (const [kind, has] of [["slides", { markdown: "# Oak table" }], ["page", { versionId: "v1" }]] as const) {
    const tab = await openTab(kind, has);
    if (kind === "slides") await tab.view("Slides"); // the other view waits for its width, and nothing is laid out here
    const frames = tab.frames(), boxes = tab.withClass("preview-box");
    assert.ok(frames.length && boxes.length === 1, `${kind}: ${frames.length} frames, ${boxes.length} boxes`);
    const [box] = boxes, inside = box.all();
    assert.ok(String(box.props.className).split(" ").includes("relative") && frames.every((f) => inside.includes(f)), kind);
    assert.deepEqual(inside.filter((n) => n.tagName === "BUTTON" || n.tagName === "A").map((n) => n.textContent), [], kind);
    await tab.leave();
  }
  assert.equal((await openTab("slides")).withClass("preview-box").length, 0, "while there are no slides, buttons can stand there");
});

test("a press outside moves nothing in the sidebar, so the click that follows lands on what was pressed", async () => {
  const tab = await openTab("slides", {}, { screen: async () => sidebar() });
  for (const { button, item } of MENUS.slice(0, 2)) {
    await tab.press(button);
    assert.ok(tab.around(item).some((c) => /(^| )absolute( |$)/.test(c)), `${button}: the menu lies over the sidebar and takes no room in it`);
    await tab.press(button);
  }
});

test("with the keyboard too only one menu is open at a time", async () => {
  const tab = await openTab("slides", {}, { screen: async () => sidebar() });
  const [spaces, account] = MENUS.map((m) => m.button), open = () => [spaces, account].map((b) => tab.attr(b, "aria-expanded") as unknown as boolean);
  await tab.press(spaces);
  await focusGoes(tab, tab.element(account)!);
  await tab.press(account);
  assert.deepEqual(open(), [false, true]);
  await focusGoes(tab, tab.element(spaces)!);
  await tab.press(spaces);
  assert.deepEqual(open(), [true, false]);
});
