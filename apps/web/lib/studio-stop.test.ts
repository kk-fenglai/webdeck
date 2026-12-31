// Stopping an AI turn in the studio UI: Stop button replaces Send while writing, immediately stops and restores text
// & attachments without overwriting newly typed text, works after reload, shows a short non-error notice, and never
// opens the SiteProblem dialog.
import { openTab, type Kind } from "./test-studio";
import test from "node:test";
import assert from "node:assert/strict";

const has = (kind: Kind) => (kind === "slides" ? { markdown: "# Cover\n" } : { versionId: "v1" });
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

    test(`${kind}, ${lang}: stopping does not overwrite new text typed in the composer`, async () => {
      const tab = await openTab(kind, has(kind), { lang });
      await tab.type("First prompt");
      tab.answers.push("never");
      await tab.send();

      // User types new words while AI is working
      await tab.type("Actually make it green");
      await tab.press(stop);

      assert.equal(tab.box(), "Actually make it green");
      assert.ok(tab.text().includes(stopped));
      assert.equal(tab.window(), null);
    });

    test(`${kind}, ${lang}: after reload while AI is still writing, Stop button is shown and stops the turn`, async () => {
      const tab = await openTab(
        kind,
        {
          ...has(kind),
          files: { f1: "brief.pdf" },
          messages: [{ id: "m1", role: "user", content: "Build report", slideIndex: null, attachments: [{ id: "f1", name: "brief.pdf" }] }],
          lock: { state: "mine", elapsedMs: 3000, versionId: kind === "page" ? "v1" : null },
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
