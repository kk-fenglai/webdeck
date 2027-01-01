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

  // --- Review #1: After reload / in a second tab, polling discovers lock mine -> free while router.refresh() updates messages ---
  test(`${kind}: Review #1a — reload/2nd tab with waitForMessageId: router.refresh() arriving mid-check must NOT cancel auto-send`, async () => {
    const token = "2026-12-31T10:05:00.000Z";
    const tab = await openTab(kind, {
      ...has(kind),
      messages: [{ id: "m1", role: "user", content: "Turn 1", slideIndex: null, attachments: [] }],
      lock: { ...mineLock(kind, token), changedAt: "2026-12-31T10:00:00.000Z" },
    }, { lang: "zh" });

    // Seed queued item with waitForMessageId: "m1" while lock is mine (reloaded tab or 2nd tab)
    await tab.does(() => {
      window.localStorage.setItem("webdeck:queued:u1:d1", JSON.stringify({
        id: "q-poll-1a",
        message: "刷新后等锁释放再发",
        attachments: [],
        slideIndex: null,
        mode: "auto",
        waitForMessageId: "m1",
        waitForToken: token,
        baseUserCount: 0,
        createdAt: Date.now(),
      }));
    });
    await tab.reload();

    let lockPollCount = 0;
    let chatCalls = 0;
    const bodies: Array<Record<string, unknown>> = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
      if (u.includes("/lock") && (!init?.method || init.method === "GET")) {
        if (u.includes("messageId=m1")) {
          // Simulate router.refresh() updating messages while GET /lock?messageId=m1 is still in flight
          await new Promise((r) => setTimeout(r, 60));
          return Response.json({ state: "free", versionId: kind === "page" ? "v2" : null, changedAt: "2026-12-31T10:01:00.000Z", turnStatus: "saved" });
        }
        lockPollCount += 1;
        if (lockPollCount === 1) {
          return Response.json({ state: "free", versionId: kind === "page" ? "v1" : null, changedAt: "2026-12-31T10:00:00.000Z" });
        }
        return Response.json({ state: "free", versionId: kind === "page" ? "v2" : null, changedAt: "2026-12-31T10:01:00.000Z" });
      }
      if (u.includes("/chat") && init?.method === "POST") {
        chatCalls += 1;
        bodies.push(JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>);
        return new Response(
          [
            `event: turn\ndata: ${JSON.stringify({ messageId: "m2", token: "2026-12-31T10:06:00.000Z" })}\n\n`,
            `event: reply\ndata: ${JSON.stringify({ text: "Done 2" })}\n\n`,
            `event: done\ndata: ${JSON.stringify(doneData(kind, "v3"))}\n\n`,
          ].join(""),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      }
      return origFetch(url, init);
    }) as typeof fetch;

    try {
      // 1st poll: lock transitions mine -> free while messages are still stale, starting GET /lock?messageId=m1
      await tab.does(() => {
        window.dispatchEvent(new Event("focus"));
      });
      // 15ms later (while ?messageId=m1 is still in flight), 2nd poll sees new changedAt -> router.refresh() updates messages
      await new Promise((r) => setTimeout(r, 15));
      tab.project.messages = [
        { id: "m1", role: "user", content: "Turn 1", slideIndex: null, attachments: [] },
        { id: "a1", role: "assistant", content: "Done 1", slideIndex: null, attachments: [] },
      ];
      tab.project.changedAt = "2026-12-31T10:01:00.000Z";
      tab.project.lock = { state: "free", versionId: kind === "page" ? "v2" : null, changedAt: "2026-12-31T10:01:00.000Z" };
      await tab.does(() => {
        window.dispatchEvent(new Event("focus"));
      });
      await new Promise((r) => setTimeout(r, 120));
      assert.equal(chatCalls, 1, "queued message must auto-send once even when router.refresh() updates messages mid-check");
      assert.equal(bodies[0]?.message, "刷新后等锁释放再发");
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test(`${kind}: Review #1b — 2nd tab with waitForMessageId=null: lock frees before router.refresh() updates messages, must auto-send once messages arrive`, async () => {
    const token = "2026-12-31T10:05:00.000Z";
    const tab = await openTab(kind, {
      ...has(kind),
      messages: [],
      lock: { ...mineLock(kind, token), changedAt: "2026-12-31T10:00:00.000Z" },
    }, { lang: "zh" });

    // Queue directly in Tab 2 where lock is mine (no waitForMessageId yet)
    await tab.type("第二标签页排队句");
    await tab.send();
    assert.ok(tab.text().includes("第二标签页排队句"));

    let chatCalls = 0;
    const bodies: Array<Record<string, unknown>> = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
      if (u.includes("/lock") && (!init?.method || init.method === "GET")) {
        // Server has committed Turn 1 and released the lock; router.refresh() will read the updated project.messages
        tab.project.messages = [
          { id: "m1", role: "user", content: "Turn 1", slideIndex: null, attachments: [] },
          { id: "a1", role: "assistant", content: "Done 1", slideIndex: null, attachments: [] },
        ];
        tab.project.changedAt = "2026-12-31T10:01:00.000Z";
        tab.project.lock = { state: "free", versionId: kind === "page" ? "v2" : null, changedAt: "2026-12-31T10:01:00.000Z" };
        return Response.json({ state: "free", versionId: kind === "page" ? "v2" : null, changedAt: "2026-12-31T10:01:00.000Z" });
      }
      if (u.includes("/chat") && init?.method === "POST") {
        chatCalls += 1;
        bodies.push(JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>);
        return new Response(
          [
            `event: turn\ndata: ${JSON.stringify({ messageId: "m2", token: "2026-12-31T10:06:00.000Z" })}\n\n`,
            `event: reply\ndata: ${JSON.stringify({ text: "Done 2" })}\n\n`,
            `event: done\ndata: ${JSON.stringify(doneData(kind, "v3"))}\n\n`,
          ].join(""),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      }
      return origFetch(url, init);
    }) as typeof fetch;

    try {
      // Lock transitions mine -> free and triggers router.refresh() to deliver Turn 1's messages
      await tab.does(() => {
        window.dispatchEvent(new Event("focus"));
      });
      await new Promise((r) => setTimeout(r, 80));

      assert.equal(chatCalls, 1, "queued message must auto-send once refreshed messages confirm Turn 1 succeeded");
      assert.equal(bodies[0]?.message, "第二标签页排队句");
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  // --- Review #2: Browser denies localStorage (or quota full) ---
  test(`${kind}: Review #2 — when localStorage is unavailable, queueing, max-1, auto-send, manual send, and cancel still work in-tab`, async () => {
    const tab = await openTab(kind, has(kind), { lang: "zh", storage: false });
    const sse1 = sseStream();
    const sse2 = sseStream();
    const bodies: Array<Record<string, unknown>> = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
      if (u.includes("/chat") && init?.method === "POST") {
        bodies.push(JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>);
        if (bodies.length === 1) return sse1.response;
        if (bodies.length === 2) return sse2.response;
        return new Response(
          [
            `event: turn\ndata: ${JSON.stringify({ messageId: "m3", token: "2026-12-31T10:07:00.000Z" })}\n\n`,
            `event: reply\ndata: ${JSON.stringify({ text: "Done 3" })}\n\n`,
            `event: done\ndata: ${JSON.stringify(doneData(kind, "v4"))}\n\n`,
          ].join(""),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      }
      return origFetch(url, init);
    }) as typeof fetch;

    try {
      await tab.type("Turn 1");
      await tab.send();

      // Queue 1st message while storage is denied
      await tab.type("内存排队一");
      await tab.send();
      assert.ok(tab.text().includes("内存排队一"), "queued message must appear even without localStorage");

      // Queue 2nd message -> must explain why and NOT overwrite 1st
      await tab.type("第二句不能覆盖");
      await tab.send();
      assert.ok(tab.text().includes("最多排 1 句"), "max-1 notice must appear without localStorage");
      assert.ok(tab.text().includes("内存排队一"), "1st queued message must not be overwritten");
      assert.equal(tab.box(), "第二句不能覆盖", "2nd typed text must stay in box");
      await tab.type("");

      // Finish Turn 1 -> queued message must auto-send!
      await tab.does(() => {
        sse1.send("reply", { text: "Done 1" });
        sse1.send("done", doneData(kind, "v2"));
        sse1.close();
      });
      assert.equal(bodies.length, 2, "queued message must auto-send when localStorage is unavailable");
      assert.equal(bodies[1]?.message, "内存排队一");

      // Turn 2 receives SSE `turn` so the queued slot clears, then queue another, fail Turn 2, and click manual "立即发送"
      await tab.does(() => {
        sse2.send("turn", { messageId: "m2", token: "2026-12-31T10:06:00.000Z" });
      });
      await tab.type("失败后手动发");
      await tab.send();
      await tab.does(() => {
        sse2.send("error", { message: { code: "unknown" } });
        sse2.close();
      });
      assert.equal(bodies.length, 2, "must not auto-send after failure");
      await tab.press("立即发送");
      assert.equal(bodies.length, 3, "manual send button must work when localStorage is unavailable");
      assert.equal(bodies[2]?.message, "失败后手动发");
    } finally {
      try { sse1.close(); } catch {}
      try { sse2.close(); } catch {}
      globalThis.fetch = origFetch;
    }
  });

  // --- Review #3: Attachment deleted or selected slide gone while queued -> user can put back into composer without overwriting typed draft ---
  test(`${kind}: Review #3 — removed attachment (409 source.gone) keeps queued text editable via put-back without overwriting draft`, async () => {
    const tab = await openTab(kind, { ...has(kind), files: { "f-a.pdf": "a.pdf" } }, { lang: "zh" });
    const sse1 = sseStream();
    let chatCalls = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
      if (u.includes("/chat") && init?.method === "POST") {
        chatCalls += 1;
        if (chatCalls === 1) return sse1.response;
        return Response.json({ error: { code: "source.gone" }, gone: ["f-a.pdf"] }, { status: 409 });
      }
      return origFetch(url, init);
    }) as typeof fetch;

    try {
      await tab.type("Turn 1");
      await tab.send();
      await tab.attach("a.pdf");
      await tab.uploaded();
      await tab.type("带附件的排队句");
      await tab.send();

      // User starts typing another draft in composer before Turn 1 finishes
      await tab.type("正在打的新草稿");

      await tab.does(() => {
        sse1.send("reply", { text: "Done 1" });
        sse1.send("done", doneData(kind, "v2"));
        sse1.close();
      });

      assert.equal(chatCalls, 2, "auto-send attempted once and got 409 source.gone");
      assert.ok(tab.text().includes("带附件的排队句"), "queued text must stay visible");
      // Put back into composer without overwriting draft
      await tab.press("放回输入框");
      const val = tab.box();
      assert.ok(val.includes("带附件的排队句"), "queued text must be restored into composer");
      assert.ok(val.includes("正在打的新草稿"), "currently typed draft must NOT be overwritten");
    } finally {
      try { sse1.close(); } catch {}
      globalThis.fetch = origFetch;
    }
  });

  // --- Review #5: Network drops after server stored POST /chat but before SSE `turn` -> clicking "立即发送" verifies server first and does NOT double-send ---
  test(`${kind}: Review #5 — network drop before SSE turn checks server on manual retry and avoids duplicate send`, async () => {
    const tab = await openTab(kind, has(kind), { lang: "zh" });
    const sse1 = sseStream();
    let chatCalls = 0;
    let probeCalls = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
      if (u.includes("/chat") && init?.method === "POST") {
        chatCalls += 1;
        if (chatCalls === 1) return sse1.response;
        // Simulate: request reached server and was stored, then connection dropped before SSE `turn` event arrived
        throw new TypeError("Failed to fetch");
      }
      if (u.includes("/lock") && u.includes("sha=") && (!init?.method || init.method === "GET")) {
        probeCalls += 1;
        return Response.json({ state: "free", versionId: kind === "page" ? "v3" : null, changedAt: "2026-12-31T10:02:00.000Z", arrived: true });
      }
      return origFetch(url, init);
    }) as typeof fetch;

    try {
      await tab.type("Turn 1");
      await tab.send();
      await tab.type("断网但已到达服务端的消息");
      await tab.send();

      await tab.does(() => {
        sse1.send("reply", { text: "Done 1" });
        sse1.send("done", doneData(kind, "v2"));
        sse1.close();
      });

      assert.equal(chatCalls, 2, "auto-send attempted once and dropped");
      assert.ok(tab.text().includes("断网但已到达服务端的消息"), "queued message stays visible after network drop");

      // User clicks "立即发送": must probe server first, see arrived=true, clear queue, and NOT send a 3rd POST /chat!
      await tab.press("立即发送");
      assert.equal(probeCalls, 1, "must probe server before retrying an uncertain network-dropped send");
      assert.equal(chatCalls, 2, "must NOT send a duplicate POST /chat when server confirms message already arrived");
      assert.ok(!tab.text().includes("断网但已到达服务端的消息"), "queued bar clears once confirmed arrived");
    } finally {
      try { sse1.close(); } catch {}
      globalThis.fetch = origFetch;
    }
  });

  // --- Review #6: Mobile touch targets for Stop and QueuedBar buttons are >= 40px (h-10 / size-10) ---
  test(`${kind}: Review #6 — Stop button and QueuedBar action buttons have >= 40px mobile touch targets`, async () => {
    const tab = await openTab(kind, has(kind), { lang: "zh" });
    const sse1 = sseStream();
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
      if (u.includes("/chat") && init?.method === "POST") return sse1.response;
      return origFetch(url, init);
    }) as typeof fetch;

    try {
      await tab.type("Turn 1");
      await tab.send();
      await tab.type("触控目标测试");
      await tab.send();

      const stopClass = String(tab.attr("停止", "className") ?? "");
      const cancelClass = String(tab.attr("取消排队", "className") ?? "");
      assert.ok(/\bh-10\b|\bh-11\b|\bmin-h-10\b|\bmin-h-11\b/.test(stopClass), `Stop button must be >=40px on mobile, got: ${stopClass}`);
      assert.ok(/\bsize-10\b|\bsize-11\b/.test(cancelClass), `Cancel button must be >=40px on mobile, got: ${cancelClass}`);
    } finally {
      try { sse1.close(); } catch {}
      globalThis.fetch = origFetch;
    }
  });
}
