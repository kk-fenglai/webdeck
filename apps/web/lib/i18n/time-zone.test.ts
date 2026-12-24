import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { I18nProvider } from "@/components/i18n";
import { VersionList } from "@/components/slides-menus";
import { makeFmt } from "./core";
import { momentIn, timeZoneScript } from "./time-zone";

type Opened = { cookie: string; reloads: number; hidden: boolean };
/** Opens a page whose head has this script, in a browser in `zone`, as React sends it. */
function open(zone: string | undefined, written: string | null, cookie = "", keepsCookies = true): Opened {
  const html = renderToString(createElement("script", null, timeZoneScript(written)));
  const code = html.match(/^<script>(.*)<\/script>$/)![1];
  const seen: Opened = { cookie, reloads: 0, hidden: false };
  const document = {
    documentElement: { style: { set visibility(v: string) { seen.hidden = v === "hidden"; } } },
    get cookie() { return seen.cookie; },
    set cookie(v: string) { if (keepsCookies) seen.cookie = [...seen.cookie.split("; ").filter((c) => c && !c.startsWith("tz=")), v.split(";")[0]].join("; "); },
  };
  new Function("Intl", "document", "location", code)({ DateTimeFormat: () => ({ resolvedOptions: () => ({ timeZone: zone }) }) }, document, { reload: () => { seen.reloads++; } });
  return seen;
}

test("a page with times in another zone than the browser's is asked for again unseen, once", () => {
  const first = open("Asia/Shanghai", "UTC", "lang=zh");
  assert.deepEqual(first, { cookie: "lang=zh; tz=Asia/Shanghai", reloads: 1, hidden: true });
  assert.deepEqual(open("Asia/Shanghai", "Asia/Shanghai", first.cookie), { cookie: first.cookie, reloads: 0, hidden: false });
  assert.equal(open("Asia/Shanghai", "UTC", first.cookie).reloads, 0, "a zone the server does not know does not go round in circles");
});

test("someone who travelled gets the times of where they are now", () => {
  assert.deepEqual(open("Europe/Berlin", "Asia/Shanghai", "tz=Asia/Shanghai"), { cookie: "tz=Europe/Berlin", reloads: 1, hidden: true });
});

test("a page right already or without times only tells the zone, and one that keeps no cookies stays as it is", () => {
  assert.deepEqual(open("Asia/Shanghai", "Asia/Shanghai"), { cookie: "tz=Asia/Shanghai", reloads: 0, hidden: false });
  assert.deepEqual(open("Asia/Shanghai", null), { cookie: "tz=Asia/Shanghai", reloads: 0, hidden: false });
  assert.deepEqual(open("Asia/Shanghai", "UTC", "", false), { cookie: "", reloads: 0, hidden: false });
  assert.deepEqual(open(undefined, "UTC"), { cookie: "", reloads: 0, hidden: false });
});

test("client components write the server's text whatever zone the machine is in", () => {
  const at = "2026-12-22T23:48:00Z";
  const router = { refresh() {} } as never;
  const list = createElement(VersionList, { versions: [{ id: "v", version: 1, note: "", at, published: false }], earlier: async () => [], current: 1, live: null });
  const before = process.env.TZ;
  try {
    for (const [timeZone, text] of [["Asia/Shanghai", "23 Dec, 07:48"], ["Europe/Berlin", "23 Dec, 00:48"], ["America/Los_Angeles", "22 Dec, 15:48"]]) {
      assert.equal(makeFmt("en", timeZone).fmtDate(at), text);
      for (const machine of ["UTC", "Asia/Tokyo"]) {
        process.env.TZ = machine;
        const provider = createElement(I18nProvider, { lang: "en", timeZone, children: list });
        assert.ok(renderToString(createElement(AppRouterContext.Provider, { value: router }, provider)).includes(`>${text}<`), `${timeZone} on ${machine}`);
      }
    }
  } finally {
    if (before === undefined) delete process.env.TZ; else process.env.TZ = before;
  }
});

test("a day and time somewhere is one moment, also around a change of the clock", () => {
  for (const [timeZone, local, moment] of [
    ["Asia/Shanghai", "2026-12-16T00:00:00", "2026-12-15T16:00:00.000Z"],
    ["America/Los_Angeles", "2026-12-31T23:59:59", "2027-01-01T07:59:59.000Z"],
    ["Europe/Berlin", "2026-03-29T00:00:00", "2026-03-28T23:00:00.000Z"], // the clock goes forward later that day
    ["Europe/Berlin", "2026-03-29T23:59:59", "2026-03-29T21:59:59.000Z"],
    ["America/Santiago", "2026-09-06T00:00:00", "2026-09-06T04:00:00.000Z"], // from 23:59 to 01:00
    ["Europe/Berlin", "2026-10-25T02:30:00", "2026-10-25T00:30:00.000Z"], // comes twice
    ["Pacific/Kiritimati", "2026-01-01T00:00:00", "2025-12-31T10:00:00.000Z"],
    ["UTC", "2026-01-01T00:00:00", "2026-01-01T00:00:00.000Z"],
  ]) assert.equal(momentIn(timeZone, local).toISOString(), moment, `${timeZone} ${local}`);
});
