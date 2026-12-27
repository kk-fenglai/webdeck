// The menus that drop from a button, all three by the same rules: a click outside, Esc or a click in the preview closes them.
// Not a browser: see test-studio.ts.
import { openTab } from "../test-studio";
import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { AppSidebar } from "@/components/shell/app-sidebar";
import { MoreMenu } from "@/components/studio/more-menu";

const sidebar = () => createElement(PathnameContext.Provider, { value: "/home" }, createElement(AppSidebar, {
  space: "s", spaces: [{ id: "s", name: "Sample", personal: false }, { id: "p", name: "Ann's own", personal: true }], user: { name: "Ann", email: "ann@example.com", role: "member" }, logout() {},
}));
const MENUS = [
  { name: "the spaces", button: "Allpage Sample", item: "Ann's ownPersonal space", screen: sidebar },
  { name: "the account", button: "AAnnSales rep", item: "Sign out", screen: sidebar },
  { name: "More", button: "More", item: "Rename", screen: () => createElement(MoreMenu, { items: [{ key: "rename", label: "Rename", onSelect() {} }] }) },
];
type Heard = { heard: Map<string, Set<(e: object) => void>>; activeElement: unknown; all(): { tagName: string; textContent: string; props: Record<string, unknown> }[] };
const page = () => document as unknown as Heard;

for (const menu of MENUS) {
  const open = async () => {
    const tab = await openTab("slides", {}, { screen: async () => menu.screen() });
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

  test(`${menu.name}: a click in the preview, which is a page of its own, closes the menu`, async () => {
    const { tab, isOpen } = await open();
    await tab.does(() => window.dispatchEvent(new Event("blur")));
    assert.ok(!isOpen());
  });
}

test("a press outside moves nothing in the sidebar, so the click that follows lands on what was pressed", async () => {
  const tab = await openTab("slides", {}, { screen: async () => sidebar() });
  for (const { button, item } of MENUS.slice(0, 2)) {
    await tab.press(button);
    assert.ok(tab.around(item).some((c) => /(^| )absolute( |$)/.test(c)), `${button}: the menu lies over the sidebar and takes no room in it`);
    await tab.press(button);
  }
});
