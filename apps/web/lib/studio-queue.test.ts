// Queuing a follow-up message while AI is writing in PageStudio and SlidesStudio:
// typing & sending while busy, auto-send once on done/answered, × cancel, max 1 queued without losing input,
// hold for user decision on fail/stop without mixing with stop-restored text, reload & close/reopen persistence,
// cross-tab single-send dedup, colleague lock protection, auto-send rejection without infinite retry,
// attachment & slideIndex snapshot, and account/deck isolation.
import { openTab, type Kind } from "./test-studio";
import test from "node:test";
import assert from "node:assert/strict";

const TWO_SLIDES = "# Cover\n\n---\n\n## Pricing\n";
const has = (kind: Kind) => (kind === "slides" ? { markdown: TWO_SLIDES } : { versionId: "v1" });
const mineLock = (kind: Kind, token = "2026-12-31T10:05:00.000Z") => ({
  state: "mine" as const,
  elapsedMs: 1000,
  token,
  versionId: kind === "page" ? "v1" : null,
});

function sseStream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(c) { controller = c; },
  });
  return {
    response: new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }),
    send(event: string, data: unknown) {
      controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
    },
    close() {
      controller.close();
    },
  };
}

const doneData = (kind: Kind, versionId = "v2") =>
  kind === "slides"
    ? { markdown: TWO_SLIDES, mark: "m-new", data: { values: {}, charts: {} }, notices: [], versionId }
    : { notices: [], versionId };

const LABELS = {
  zh: { stop: "停止", cancel: "取消排队", sendQueued: "立即发送", stopped: "已停止" },
  en: { stop: "Stop", cancel: "Remove queued message", sendQueued: "Send now", stopped: "Stopped" },
} as const;

for (const kind of ["page", "slides"] as const) {
  for (const lang of ["zh", "en"] as const) {
    const L = LABELS[lang];

    test(`${kind}, ${lang}: queue while AI is writing, Stop stays separate, and auto-sends once when AI finishes`, async () => {
      const tab = await openTab(kind, has(kind), { lang });
      const sse1 = sseStream();
      const origFetch = globalThis.fetch;
      let chatCalls = 0;
      const bodies: Record<string, unknown>[] = [];

      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url).endsWith("/chat") && init?.method === "POST") {
          chatCalls++;
          bodies.push(JSON.parse(init.body as string));
          if (chatCalls === 1) {
            sse1.send("turn", { messageId: "m1", token: "2026-12-31T10:05:00.000Z" });
            return sse1.response;
          }
          return new Response(
            [
              `event: turn\ndata: ${JSON.stringify({ messageId: "m2", token: "2026-12-31T10:06:00.000Z" })}\n\n`,
              `event: reply\ndata: ${JSON.stringify({ text: "Done 2" })}\n\n`,
              `event: done\ndata: ${JSON.stringify(doneData(kind, "v3"))}\n\n`,
            ].join(""),
          );
        }
        return origFetch(url, init);
      }) as typeof fetch;

      try {
        await tab.type("First prompt");
        await tab.send();
        assert.equal(chatCalls, 1);
        assert.equal(tab.disabled(L.stop), false);

        // Type and queue while AI is still writing
        await tab.type("Second prompt");
        assert.equal(tab.canSend(), true, "Send button must be enabled while AI is writing");
        await tab.send();

        assert.equal(chatCalls, 1, "must NOT send immediately while Turn 1 is running");
        assert.equal(tab.box(), "", "composer cleared after queuing");
        assert.ok(tab.text().includes("Second prompt"), "queued message shown below composer");
        assert.equal(tab.disabled(L.stop), false, "Stop button still works independently");
        assert.equal(tab.disabled(L.cancel), false, "cancel (×) button shown on queued item");

        // Finish Turn 1 -> queued message auto-sends exactly once
        await tab.does(() => {
          sse1.send("reply", { text: "Done 1" });
          sse1.send("done", doneData(kind, "v2"));
          sse1.close();
        });

        assert.equal(chatCalls, 2, "queued message must auto-send exactly once");
        assert.equal(bodies[1].message, "Second prompt");
        assert.throws(() => tab.button(L.cancel), "queued bar cleared once sent");
      } finally {
        try { sse1.close(); } catch {}
        globalThis.fetch = origFetch;
      }
    });

    test(`${kind}, ${lang}: cancel queued message with × prevents auto-send`, async () => {
      const tab = await openTab(kind, has(kind), { lang });
      const sse1 = sseStream();
      const origFetch = globalThis.fetch;
      let chatCalls = 0;

      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url).endsWith("/chat") && init?.method === "POST") {
          chatCalls++;
          sse1.send("turn", { messageId: "m1", token: "2026-12-31T10:05:00.000Z" });
          return sse1.response;
        }
        return origFetch(url, init);
      }) as typeof fetch;

      try {
        await tab.type("First prompt");
        await tab.send();
        await tab.type("Cancel me");
        await tab.send();
        assert.ok(tab.text().includes("Cancel me"));

        await tab.press(L.cancel);
        assert.equal(tab.text().includes("Cancel me"), false);

        await tab.does(() => {
          sse1.send("reply", { text: "Done 1" });
          sse1.send("done", doneData(kind, "v2"));
          sse1.close();
        });
        assert.equal(chatCalls, 1, "cancelled message must not be sent");
      } finally {
        try { sse1.close(); } catch {}
        globalThis.fetch = origFetch;
      }
    });

    test(`${kind}, ${lang}: max 1 queued message — 2nd send explains why and keeps newly typed text`, async () => {
      const tab = await openTab(kind, has(kind), { lang });
      await tab.type("First prompt");
      tab.answers.push("never");
      await tab.send();

      await tab.type("Queued one");
      await tab.send();
      assert.equal(tab.box(), "");

      // Attempt to queue a 2nd message
      await tab.type("Keep this draft");
      await tab.send();

      assert.equal(tab.box(), "Keep this draft", "newly typed text must NOT be lost");
      assert.ok(tab.text().includes("Queued one"), "first queued message stays intact");
      assert.ok(
        lang === "zh" ? tab.text().includes("最多排 1 句") : /1 message/i.test(tab.text()),
        `expected clear limit notice in ${lang}, got: ${tab.text()}`,
      );
    });

    test(`${kind}, ${lang}: when Turn 1 is stopped, queued message stays separate for user decision and does not mix with restored prompt or typed draft`, async () => {
      const tab = await openTab(kind, has(kind), { lang });
      await tab.type("First prompt");
      tab.answers.push("never");
      await tab.send();
      tab.project.lock = mineLock(kind);

      await tab.type("Queued next");
      await tab.send();
      await tab.type("Typing third");

      await tab.press(L.stop);

      assert.equal(tab.box(), "First prompt\n\nTyping third", "restored prompt merges with typed draft only, not queued message");
      assert.equal(tab.requests.length, 1, "queued message must NOT auto-send after stop");
      assert.ok(tab.text().includes("Queued next"), "queued message remains visible");
      assert.equal(tab.disabled(L.sendQueued), false, "manual send button available on queued item");
      assert.equal(tab.disabled(L.cancel), false, "cancel button available on queued item");

      // User decides to send the queued message manually
      tab.answers.push({
        events: [
          { event: "turn", data: { messageId: "m2", token: "2026-12-31T10:06:00.000Z" } },
          { event: "reply", data: { text: "OK" } },
          { event: "done", data: doneData(kind, "v2") },
        ],
      });
      await tab.press(L.sendQueued);
      assert.equal(tab.requests.length, 2);
      assert.equal(tab.requests[1].message, "Queued next");
      assert.equal(tab.box(), "First prompt\n\nTyping third", "composer text untouched when sending queued item");
    });

    test(`${kind}, ${lang}: when Turn 1 fails, queued message does NOT auto-send and stays for user decision`, async () => {
      const tab = await openTab(kind, has(kind), { lang });
      const sse1 = sseStream();
      const origFetch = globalThis.fetch;
      let chatCalls = 0;

      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url).endsWith("/chat") && init?.method === "POST") {
          chatCalls++;
          if (chatCalls === 1) {
            sse1.send("turn", { messageId: "m1", token: "2026-12-31T10:05:00.000Z" });
            return sse1.response;
          }
          return new Response(
            [
              `event: turn\ndata: ${JSON.stringify({ messageId: "m2", token: "2026-12-31T10:06:00.000Z" })}\n\n`,
              `event: reply\ndata: ${JSON.stringify({ text: "OK" })}\n\n`,
              `event: done\ndata: ${JSON.stringify(doneData(kind, "v2"))}\n\n`,
            ].join(""),
          );
        }
        return origFetch(url, init);
      }) as typeof fetch;

      try {
        await tab.type("First prompt");
        await tab.send();
        await tab.type("Queued after fail");
        await tab.send();

        await tab.does(() => {
          sse1.send("error", { message: { code: "ai.unavailable" } });
          sse1.close();
        });

        assert.equal(chatCalls, 1, "must NOT auto-send when Turn 1 failed");
        assert.ok(tab.text().includes("Queued after fail"));
        assert.equal(tab.disabled(L.sendQueued), false);
      } finally {
        try { sse1.close(); } catch {}
        globalThis.fetch = origFetch;
      }
    });

    test(`${kind}, ${lang}: answer-only Turn 1 (no new version) still triggers auto-send of queued message`, async () => {
      const tab = await openTab(kind, has(kind), { lang });
      const sse1 = sseStream();
      const origFetch = globalThis.fetch;
      let chatCalls = 0;
      const bodies: Record<string, unknown>[] = [];

      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url).endsWith("/chat") && init?.method === "POST") {
          chatCalls++;
          bodies.push(JSON.parse(init.body as string));
          if (chatCalls === 1) {
            sse1.send("turn", { messageId: "m1", token: "2026-12-31T10:05:00.000Z" });
            return sse1.response;
          }
          return new Response(
            [
              `event: turn\ndata: ${JSON.stringify({ messageId: "m2", token: "2026-12-31T10:06:00.000Z" })}\n\n`,
              `event: reply\ndata: ${JSON.stringify({ text: "Updated" })}\n\n`,
              `event: done\ndata: ${JSON.stringify(doneData(kind, "v2"))}\n\n`,
            ].join(""),
          );
        }
        return origFetch(url, init);
      }) as typeof fetch;

      try {
        await tab.type("How many items?");
        await tab.send();
        await tab.type("Now change title");
        await tab.send();

        await tab.does(() => {
          sse1.send("reply", { text: "There are 3 items." });
          sse1.send("answered", {});
          sse1.close();
        });

        assert.equal(chatCalls, 2, "answer-only turn must trigger auto-send");
        assert.equal(bodies[1].message, "Now change title");
      } finally {
        try { sse1.close(); } catch {}
        globalThis.fetch = origFetch;
      }
    });
  }
}

for (const kind of ["page", "slides"] as const) {
  test(`${kind}: reload when Turn 1 just finished auto-sends queued message once; another reload does not resend`, async () => {
    const tab = await openTab(kind, has(kind), { lang: "zh" });
    const sse1 = sseStream();
    const origFetch = globalThis.fetch;
    let chatCalls = 0;

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith("/chat") && init?.method === "POST") {
        chatCalls++;
        if (chatCalls === 1) {
          sse1.send("turn", { messageId: "m1", token: "2026-12-31T10:05:00.000Z" });
          return sse1.response;
        }
        tab.project.messages.push(
          { id: "m2", role: "user", content: "After reload", slideIndex: null, attachments: [] },
          { id: "a2", role: "assistant", content: "Done 2", slideIndex: null, attachments: [] },
        );
        return new Response(
          [
            `event: turn\ndata: ${JSON.stringify({ messageId: "m2", token: "2026-12-31T10:06:00.000Z" })}\n\n`,
            `event: reply\ndata: ${JSON.stringify({ text: "Done 2" })}\n\n`,
            `event: done\ndata: ${JSON.stringify(doneData(kind, "v3"))}\n\n`,
          ].join(""),
        );
      }
      return origFetch(url, init);
    }) as typeof fetch;

    try {
      await tab.type("Turn 1");
      await tab.send();
      await tab.type("After reload");
      await tab.send();

      // Simulate Turn 1 finishing on server right as user reloads (sessionStorage cleared like a new tab too)
      tab.project.messages = [
        { id: "m1", role: "user", content: "Turn 1", slideIndex: null, attachments: [] },
        { id: "a1", role: "assistant", content: "Done 1", slideIndex: null, attachments: [] },
      ];
      tab.project.lock = { state: "free", versionId: kind === "page" ? "v2" : null };
      tab.session.items.clear();

      await tab.reload();
      assert.equal(chatCalls, 2, "must auto-send once after reload when Turn 1 succeeded");

      // Reload again -> must NOT send a second time
      await tab.reload();
      assert.equal(chatCalls, 2, "must NOT send twice on subsequent reload");
    } finally {
      try { sse1.close(); } catch {}
      globalThis.fetch = origFetch;
    }
  });

  test(`${kind}: lock held by colleague — does not steal and does not lose queued message`, async () => {
    const tab = await openTab(
      kind,
      { ...has(kind), lock: { state: "held", name: "Bob", elapsedMs: 3000, versionId: kind === "page" ? "v1" : null } },
      { lang: "zh" },
    );
    await tab.type("Wait for Bob");
    await tab.send();

    assert.equal(tab.requests.length, 0, "must NOT send while Bob holds lock");
    assert.ok(tab.text().includes("Wait for Bob"), "queued message is preserved");

    // Reload when Bob finished -> still preserved, not lost
    tab.project.lock = { state: "free", versionId: kind === "page" ? "v2" : null };
    await tab.reload();
    assert.equal(tab.requests.length, 0, "must NOT auto-steal after colleague turn");
    assert.ok(tab.text().includes("Wait for Bob"), "queued message still preserved for user decision");
    assert.equal(tab.disabled("立即发送"), false);
  });

  test(`${kind}: auto-send rejected (409 lock / network disconnect) keeps message and does not retry infinitely`, async () => {
    for (const rejection of [
      { status: 409, body: { error: { code: "page.busyBy", params: { name: "Bob" } } } },
      "no connection" as const,
    ]) {
      const tab = await openTab(kind, has(kind), { lang: "zh" });
      const sse1 = sseStream();
      const origFetch = globalThis.fetch;
      let chatCalls = 0;

      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url).endsWith("/chat") && init?.method === "POST") {
          chatCalls++;
          if (chatCalls === 1) {
            sse1.send("turn", { messageId: "m1", token: "2026-12-31T10:05:00.000Z" });
            return sse1.response;
          }
          if (rejection === "no connection") throw new TypeError("Failed to fetch");
          return Response.json(rejection.body, { status: rejection.status });
        }
        return origFetch(url, init);
      }) as typeof fetch;

      try {
        await tab.type("Turn 1");
        await tab.send();
        await tab.type("Keep me on reject");
        await tab.send();

        await tab.does(() => {
          sse1.send("reply", { text: "Done 1" });
          sse1.send("done", doneData(kind, "v2"));
          sse1.close();
        });
        await new Promise((r) => setTimeout(r, 40));

        assert.equal(chatCalls, 2, "must attempt auto-send once and NOT retry infinitely");
        assert.ok(tab.text().includes("Keep me on reject"), "queued message kept after rejection");
        assert.equal(tab.disabled("立即发送"), false, "manual retry available");
      } finally {
        try { sse1.close(); } catch {}
        globalThis.fetch = origFetch;
      }
    }
  });

  test(`${kind}: switching accounts isolates queued messages`, async () => {
    const tab = await openTab(kind, has(kind), { lang: "zh", me: "u1" });
    await tab.type("Turn 1");
    tab.answers.push("never");
    await tab.send();
    await tab.type("Secret for u1");
    await tab.send();
    assert.ok(tab.text().includes("Secret for u1"));

    // Switch to u2 with free lock -> must NOT see or send u1's queued message
    tab.project.lock = { state: "free", versionId: kind === "page" ? "v2" : null };
    await tab.reload("u2");
    assert.equal(tab.text().includes("Secret for u1"), false, "u2 must not see u1's queued message");
    assert.equal(tab.requests.length, 1, "u2 must not send u1's queued message");
  });

  test(`${kind}: snapshots attachments (and selected slide for slides) at the moment of queueing`, async () => {
    const tab = await openTab(kind, { ...has(kind), files: { "f-a.pdf": "a.pdf", "f-b.pdf": "b.pdf" } }, { lang: "zh" });
    const sse1 = sseStream();
    const origFetch = globalThis.fetch;
    let chatCalls = 0;
    const bodies: Record<string, unknown>[] = [];

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith("/chat") && init?.method === "POST") {
        chatCalls++;
        bodies.push(JSON.parse(init.body as string));
        if (chatCalls === 1) {
          sse1.send("turn", { messageId: "m1", token: "2026-12-31T10:05:00.000Z" });
          return sse1.response;
        }
        return new Response(
          [
            `event: turn\ndata: ${JSON.stringify({ messageId: "m2", token: "2026-12-31T10:06:00.000Z" })}\n\n`,
            `event: reply\ndata: ${JSON.stringify({ text: "Done 2" })}\n\n`,
            `event: done\ndata: ${JSON.stringify(doneData(kind, "v3"))}\n\n`,
          ].join(""),
        );
      }
      return origFetch(url, init);
    }) as typeof fetch;

    try {
      await tab.type("Turn 1");
      await tab.send();

      // Attach a.pdf (and select slide 2 for slides) when queueing
      await tab.attach("a.pdf");
      await tab.uploaded();
      if (kind === "slides") await tab.pick("Pricing");
      await tab.type("Queued with snapshot");
      await tab.send();

      // Change selection and attach another file in composer AFTER queueing
      if (kind === "slides") await tab.pick("Cover");
      await tab.attach("b.pdf");
      await tab.uploaded();

      await tab.does(() => {
        sse1.send("reply", { text: "Done 1" });
        sse1.send("done", doneData(kind, "v2"));
        sse1.close();
      });

      assert.equal(chatCalls, 2);
      assert.equal(bodies[1].message, "Queued with snapshot");
      assert.deepEqual(bodies[1].attachments, ["f-a.pdf"], "must use attachments from queueing time");
      if (kind === "slides") {
        assert.equal(bodies[1].slideIndex, 1, "must use slideIndex from queueing time");
      }
    } finally {
      try { sse1.close(); } catch {}
      globalThis.fetch = origFetch;
    }
  });

  test(`${kind}: auto-send rejected with 402 balance.low keeps queued message without infinite retry`, async () => {
    const tab = await openTab(kind, has(kind), { lang: "zh" });
    const sse1 = sseStream();
    let chatCalls = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
      if (u.includes("/chat") && init?.method === "POST") {
        chatCalls += 1;
        if (chatCalls === 1) return sse1.response;
        return new Response(JSON.stringify({ code: "balance.low" }), {
          status: 402,
          headers: { "Content-Type": "application/json" },
        });
      }
      return origFetch(url, init);
    }) as typeof fetch;

    try {
      await tab.type("Turn 1");
      await tab.send();
      await tab.type("Queued low balance");
      await tab.send();

      await tab.does(() => {
        sse1.send("reply", { text: "Done 1" });
        sse1.send("done", doneData(kind, "v2"));
        sse1.close();
      });

      assert.equal(chatCalls, 2, "must attempt auto-send once and stop on 402");
      assert.ok(tab.text().includes("Queued low balance"), "queued message must stay visible after 402");
      assert.ok(tab.button("立即发送"), "manual send button must be available");
      await new Promise((r) => setTimeout(r, 150));
      assert.equal(chatCalls, 2, "must not retry infinitely after 402");
    } finally {
      try { sse1.close(); } catch {}
      globalThis.fetch = origFetch;
    }
  });

  test(`${kind}: second tab skips auto-send when first tab already claimed the queued message`, async () => {
    const tab = await openTab(kind, has(kind), { lang: "zh" });
    const sse1 = sseStream();
    let chatCalls = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
      if (u.includes("/chat") && init?.method === "POST") {
        chatCalls += 1;
        if (chatCalls === 1) return sse1.response;
        return new Response(
          [
            `event: reply\ndata: ${JSON.stringify({ text: "Done 2" })}\n\n`,
            `event: done\ndata: ${JSON.stringify(doneData(kind, "v3"))}\n\n`,
          ].join(""),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      }
      return origFetch(url, init);
    }) as typeof fetch;

    try {
      await tab.type("Turn 1");
      await tab.send();
      await tab.type("Queued single send");
      await tab.send();

      // Simulate another open tab winning the cross-tab claim just as Turn 1 finishes
      const raw = window.localStorage.getItem("webdeck:queued:u1:d1");
      assert.ok(raw, "queued item must be persisted in localStorage");
      const q = JSON.parse(raw) as { id: string };
      window.localStorage.setItem(
        "webdeck:queued-claim:u1:d1",
        JSON.stringify({ id: q.id, tabId: "other-tab", claimedAt: Date.now() }),
      );

      await tab.does(() => {
        sse1.send("reply", { text: "Done 1" });
        sse1.send("done", doneData(kind, "v2"));
        sse1.close();
      });

      await new Promise((r) => setTimeout(r, 100));
      assert.equal(chatCalls, 1, "tab that lost the cross-tab claim must not send a duplicate POST /chat");
    } finally {
      try { sse1.close(); } catch {}
      globalThis.fetch = origFetch;
    }
  });
}
