// Stopping an AI turn in the studio UI: Stop button replaces Send while writing, immediately stops and restores text
// & attachments without overwriting newly typed text, works after reload, shows a short non-error notice, and never
// opens the SiteProblem dialog.
import { openTab, type Kind } from "./test-studio";
import test from "node:test";
import assert from "node:assert/strict";

const has = (kind: Kind) => (kind === "slides" ? { markdown: "# Cover\n" } : { versionId: "v1" });
const mineLock = (kind: Kind) => ({ state: "mine" as const, elapsedMs: 0, token: "2026-12-31T10:05:00.000Z", versionId: kind === "page" ? "v1" : null });
const LABELS = {
  zh: { stop: "停止", stopped: "已停止" },
  en: { stop: "Stop", stopped: "Stopped" },
} as const;

for (const kind of ["page", "slides"] as const) {
  for (const lang of ["zh", "en"] as const) {
    const { stop, stopped } = LABELS[lang];

    test(`${kind}, ${lang}: shows Stop button while writing, restores message & attachments, shows short non-error notice, and allows immediate resend`, async () => {
      const tab = await openTab(kind, { ...has(kind), files: { "f-a.pdf": "a.pdf" } }, { lang });
      await tab.attach("a.pdf");
      await tab.uploaded();
      await tab.type("Make it blue");
      tab.answers.push("never");
      await tab.send();
      tab.project.lock = mineLock(kind);

      // Stop button is shown and enabled
      assert.equal(tab.disabled(stop), false);

      await tab.press(stop);

      // Restored prompt and attachment, short non-error notice, no SiteProblem window
      assert.equal(tab.box(), "Make it blue");
      assert.ok(tab.text().includes("a.pdf"), "attachment chip restored");
      assert.ok(tab.text().includes(stopped), `expected "${stopped}" in chat`);
      assert.equal(tab.window(), null, "must not open SiteProblem dialog");
      assert.equal(tab.canSend(), true, "can send next message immediately");

      // Sending next message works cleanly
      tab.answers.push({
        events: [
          { event: "turn", data: { messageId: "m2" } },
          { event: "reply", data: { text: "Updated" } },
          { event: "done", data: { markdown: "# Cover\n", mark: "x", data: { values: {}, charts: {} }, notices: [], versionId: "v2" } },
        ],
      });
      await tab.send();
      assert.equal(tab.requests.length, 2);
      assert.deepEqual((tab.requests[1] as { attachments: string[] }).attachments, ["f-a.pdf"]);
    });

    test(`${kind}, ${lang}: stopping preserves both original prompt and new text typed in the composer`, async () => {
      const tab = await openTab(kind, has(kind), { lang });
      await tab.type("First prompt");
      tab.answers.push("never");
      await tab.send();
      tab.project.lock = mineLock(kind);

      // User types new words while AI is working
      await tab.type("Actually make it green");
      await tab.press(stop);

      assert.equal(tab.box(), "First prompt\n\nActually make it green");
      assert.ok(tab.text().includes(stopped));
      assert.equal(tab.window(), null);
    });

    test(`${kind}, ${lang}: when DELETE /lock fails (500 or offline), UI does NOT claim stopped and keeps Stop button to retry`, async () => {
      const tab = await openTab(kind, has(kind), { lang });
      await tab.type("Write a hero section");
      tab.answers.push("never");
      await tab.send();
      tab.project.lock = mineLock(kind);

      const origFetch = globalThis.fetch;
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        if (u.endsWith("/lock") && init?.method === "DELETE") {
          return new Response("Internal Server Error", { status: 500 });
        }
        if (u.endsWith("/lock")) {
          throw new TypeError("Load failed");
        }
        return origFetch(url, init);
      }) as typeof fetch;

      try {
        await tab.press(stop);
        assert.equal(tab.text().includes(stopped), false, "must NOT falsely display stopped on 500/offline");
        assert.equal(tab.disabled(stop), false, "Stop button must remain enabled for retry");
        assert.equal(tab.window(), null, "must not open SiteProblem dialog");
      } finally {
        globalThis.fetch = origFetch;
      }

      // Retry after network recovers succeeds
      await tab.press(stop);
      assert.ok(tab.text().includes(stopped));
      assert.equal(tab.box(), "Write a hero section");
    });

    test(`${kind}, ${lang}: cannot send a new turn while DELETE /lock is still in flight`, async () => {
      const tab = await openTab(kind, has(kind), { lang });
      await tab.type("Turn 1");
      tab.answers.push("never");
      await tab.send();
      tab.project.lock = mineLock(kind);

      const pending = { resolve: null as ((r: Response) => void) | null };
      const origFetch = globalThis.fetch;
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url).endsWith("/lock") && init?.method === "DELETE") {
          return await new Promise<Response>((r) => { pending.resolve = r; });
        }
        return origFetch(url, init);
      }) as typeof fetch;

      let stopPromise: Promise<void> | null = null;
      try {
        stopPromise = tab.press(stop);
        await new Promise((r) => setTimeout(r, 15));

        // While DELETE /lock is in flight, Send is NOT shown and Stop button is disabled in stopping state
        assert.throws(() => tab.button(lang === "zh" ? "发送" : "Send"));
        assert.equal(tab.disabled(lang === "zh" ? "正在停止" : "Stopping"), true);

        pending.resolve?.(Response.json({ stopped: true, versionId: kind === "page" ? "v1" : null, changedAt: new Date().toISOString(), message: null }));
        pending.resolve = null;
        await stopPromise;
      } finally {
        pending.resolve?.(Response.json({ stopped: true, versionId: kind === "page" ? "v1" : null, changedAt: new Date().toISOString(), message: null }));
        await stopPromise?.catch(() => {});
        globalThis.fetch = origFetch;
      }
      assert.equal(tab.canSend(), true);
    });

    test(`${kind}, ${lang}: when server already saved before stop arrived, refreshes to show new version without saying stopped`, async () => {
      const tab = await openTab(kind, has(kind), { lang });
      await tab.type("Update page");
      tab.answers.push("never");
      await tab.send();
      tab.project.lock = mineLock(kind);

      const readsBefore = tab.reads();
      const origFetch = globalThis.fetch;
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url).endsWith("/lock") && init?.method === "DELETE") {
          return Response.json({
            stopped: false,
            versionId: kind === "page" ? "v2" : null,
            changedAt: "2099-01-01T00:00:00.000Z",
            message: null,
          });
        }
        return origFetch(url, init);
      }) as typeof fetch;

      try {
        await tab.press(stop);
        assert.equal(tab.text().includes(stopped), false, "must NOT display stopped when server already saved");
        assert.ok(tab.reads() > readsBefore, "must refresh to show the saved version");
      } finally {
        globalThis.fetch = origFetch;
      }
    });

    test(`${kind}, ${lang}: after reload while AI is still writing, Stop button is shown and stops the turn`, async () => {
      const tab = await openTab(
        kind,
        {
          ...has(kind),
          files: { f1: "brief.pdf" },
          messages: [{ id: "m1", role: "user", content: "Build report", slideIndex: null, attachments: [{ id: "f1", name: "brief.pdf" }] }],
          lock: { state: "mine", elapsedMs: 3000, token: "2026-12-31T10:05:00.000Z", versionId: kind === "page" ? "v1" : null },
        },
        { lang },
      );

      assert.equal(tab.disabled(stop), false);
      await tab.press(stop);

      assert.equal(tab.box(), "Build report");
      assert.ok(tab.text().includes("brief.pdf"));
      assert.ok(tab.text().includes(stopped));
      assert.equal(tab.window(), null);
      assert.equal(tab.canSend(), true);
    });

    test(`${kind}, ${lang}: when someone else holds the lock, Stop button is not shown`, async () => {
      const tab = await openTab(
        kind,
        {
          ...has(kind),
          lock: { state: "held", name: "Bob", elapsedMs: 3000, versionId: kind === "page" ? "v1" : null },
        },
        { lang },
      );

      assert.throws(() => tab.button(stop));
    });
  }
}
