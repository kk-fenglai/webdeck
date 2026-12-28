// The filters over the projects on the home page: a long name must not make a phone's page wider than its screen.
import test from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { I18nProvider } from "@/components/i18n";
import { ProjectFilters } from "@/components/home/project-filters";

const LONG = "Centre for Joint Operations of Key Accounts, Market Development and Channel Partners in the East and South";

test("the department and the period have a widest width, are cut with an ellipsis, and say the whole name in a tooltip and in the list", () => {
  const html = renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: {} as never }, createElement(I18nProvider as ComponentType<{ lang: string; timeZone: string }>, { lang: "en", timeZone: "UTC" },
    createElement(ProjectFilters, { query: { department: "d", period: LONG }, departments: [{ id: "d", name: LONG }], periods: [LONG] }))));
  const selects = html.match(/<select.*?<\/select>/g)!;
  assert.equal(selects.length, 2);
  for (const select of selects) {
    const [tag] = select.match(/<select[^>]*>/)!;
    assert.match(tag, /[ "]max-w-\[\d+px\][ "]/);
    assert.match(tag, /[ "]truncate[ "]/);
    assert.ok(tag.includes(`title="${LONG}"`));
    assert.ok(select.includes(`>${LONG}</option>`));
  }
});
