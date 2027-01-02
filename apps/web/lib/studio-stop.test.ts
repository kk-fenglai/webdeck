// Stopping an AI turn in the studio UI: Stop button replaces Send while writing, immediately stops and restores text
// & attachments without overwriting newly typed text, works after reload, shows a short non-error notice, and never
// opens the SiteProblem dialog.
import { openTab, type Kind } from "./test-studio";
import { DEFAULT_STOP_TIMEOUT_MS, setStopTimeoutMs, useTurnStop } from "@/components/studio/use-turn-stop";
import type { LockView } from "@/lib/pages/lock";
import { act, createElement, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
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

for (const kind of ["page", "slides"] as const) {
  test(`R2-1A (${kind}, same tab): DELETE response lost after server stopped -> clicking Stop again restores prompt & attachments without duplication`, async () => {
    const tab = await openTab(
      kind,
      { ...has(kind), files: { "f-a.pdf": "a.pdf" } },
      { lang: "zh" },
    );
    await tab.attach("a.pdf");
    await tab.uploaded();
    await tab.type("非常重要的一段需求");

    const sse = sseStream();
    let deleteCalls = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith("/chat") && init?.method === "POST") {
        sse.send("turn", { messageId: "m1", token: "2026-12-31T10:05:00.000Z" });
        return sse.response;
      }
      if (u.endsWith("/lock") && init?.method === "DELETE") {
        deleteCalls++;
        if (deleteCalls === 1) {
          tab.project.lock = { state: "free", versionId: kind === "page" ? "v1" : null };
          throw new TypeError("Failed to fetch");
        }
        return Response.json({
          stopped: false,
          versionId: kind === "page" ? "v1" : null,
          changedAt: "2026-01-01T00:00:00.000Z",
          message: null,
        });
      }
      return origFetch(url, init);
    }) as typeof fetch;

    try {
      await tab.send();
      await new Promise((r) => setTimeout(r, 20));
      await tab.type("补充一句新话");
      await tab.press("停止");
      assert.ok(tab.text().includes("未能停止"));

      await tab.press("停止");
      assert.equal(tab.box(), "非常重要的一段需求\n\n补充一句新话");
      assert.ok(tab.text().includes("已停止"));
      assert.ok(tab.text().includes("a.pdf"), "attachment chip restored");
      assert.equal(tab.canSend(), true);
    } finally {
      try { sse.close(); } catch {}
      globalThis.fetch = origFetch;
    }

    // Resend immediately to verify restored attachment is sent exactly once (no duplication)
    tab.answers.push({
      events: [
        { event: "turn", data: { messageId: "m2", token: "2026-12-31T10:10:00.000Z" } },
        { event: "reply", data: { text: "OK" } },
        { event: "done", data: { markdown: "# Cover\n", mark: "m2", data: { values: {}, charts: {} }, notices: [], versionId: "v2" } },
      ],
    });
    await tab.send();
    assert.deepEqual((tab.requests.at(-1) as { attachments: string[] }).attachments, ["f-a.pdf"]);
  });

  test(`R2-1B (${kind}, reloaded tab): DELETE response lost after server stopped -> retry Stop recovers prompt & attachments`, async () => {
    const tab = await openTab(
      kind,
      {
        ...has(kind),
        files: { f1: "brief.pdf" },
        messages: [{ id: "m1", role: "user", content: "刷新后要找回的原话", slideIndex: null, attachments: [{ id: "f1", name: "brief.pdf" }] }],
        lock: { state: "mine", elapsedMs: 3000, token: "2026-12-31T10:05:00.000Z", versionId: kind === "page" ? "v1" : null },
      },
      { lang: "zh" },
    );

    let deleteCalls = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith("/lock") && init?.method === "DELETE") {
        deleteCalls++;
        if (deleteCalls === 1) {
          tab.project.messages = [];
          tab.project.lock = { state: "free", versionId: kind === "page" ? "v1" : null };
          throw new TypeError("Failed to fetch");
        }
        return Response.json({
          stopped: false,
          versionId: kind === "page" ? "v1" : null,
          changedAt: "2026-01-01T00:00:00.000Z",
          message: null,
        });
      }
      return origFetch(url, init);
    }) as typeof fetch;

    try {
      await tab.press("停止");
      assert.ok(tab.text().includes("未能停止"));
      await tab.press("停止");
      assert.equal(tab.box(), "刷新后要找回的原话");
      assert.ok(tab.text().includes("brief.pdf"));
      assert.ok(tab.text().includes("已停止"));
      assert.equal(tab.canSend(), true);
    } finally {
      globalThis.fetch = origFetch;
    }

    tab.answers.push({
      events: [
        { event: "turn", data: { messageId: "m2", token: "2026-12-31T10:10:00.000Z" } },
        { event: "reply", data: { text: "OK" } },
        { event: "done", data: { markdown: "# Cover\n", mark: "m2", data: { values: {}, charts: {} }, notices: [], versionId: "v2" } },
      ],
    });
    await tab.send();
    assert.deepEqual((tab.requests.at(-1) as { attachments: string[] }).attachments, ["f1"]);
  });

  test(`R2-1C (${kind}, reload after lost DELETE response): recovers stashed prompt & attachments on reload without duplication, and discards stash when new version exists`, async () => {
    const tab = await openTab(
      kind,
      {
        ...has(kind),
        files: { f1: "brief.pdf" },
        messages: [{ id: "m1", role: "user", content: "刷新恢复原话", slideIndex: null, attachments: [{ id: "f1", name: "brief.pdf" }] }],
        lock: { state: "mine", elapsedMs: 3000, token: "2026-12-31T10:05:00.000Z", versionId: kind === "page" ? "v1" : null },
      },
      { lang: "zh" },
    );

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith("/lock") && init?.method === "DELETE") {
        // Server stopped and deleted message, response dropped
        tab.project.messages = [];
        tab.project.lock = { state: "free", versionId: kind === "page" ? "v1" : null };
        throw new TypeError("Failed to fetch");
      }
      return origFetch(url, init);
    }) as typeof fetch;

    try {
      await tab.type("新打的字");
      await tab.press("停止");
      assert.ok(tab.text().includes("未能停止"));
    } finally {
      globalThis.fetch = origFetch;
    }

    // User reloads instead of clicking Stop again: stashed prompt + new text + attachment are recovered without duplication
    await tab.reload();
    assert.equal(tab.box(), "刷新恢复原话\n\n新打的字");
    assert.ok(tab.text().includes("brief.pdf"));
    assert.equal(tab.canSend(), true);

    // Reloading a second time must not duplicate the prompt
    await tab.reload();
    assert.equal(tab.box(), "刷新恢复原话\n\n新打的字");

    // Now verify: if server DID produce a new version before reload, stash is discarded and NOT backfilled
    const tab2 = await openTab(
      kind,
      {
        ...has(kind),
        files: { f1: "brief.pdf" },
        messages: [{ id: "m1", role: "user", content: "已存盘的原话", slideIndex: null, attachments: [{ id: "f1", name: "brief.pdf" }] }],
        lock: { state: "mine", elapsedMs: 3000, token: "2026-12-31T10:05:00.000Z", versionId: kind === "page" ? "v1" : null },
      },
      { lang: "zh" },
    );
    const origFetch2 = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith("/lock") && init?.method === "DELETE") {
        tab2.project.messages = [
          { id: "m1", role: "user", content: "已存盘的原话", slideIndex: null, attachments: [{ id: "f1", name: "brief.pdf" }] },
          { id: "a1", role: "assistant", content: "已生成新版", slideIndex: null, attachments: [] },
        ];
        tab2.project.versionId = kind === "page" ? "v2" : null;
        tab2.project.changedAt = "2099-01-01T00:00:00.000Z";
        tab2.project.lock = { state: "free", versionId: kind === "page" ? "v2" : null };
        throw new TypeError("Failed to fetch");
      }
      return origFetch2(url, init);
    }) as typeof fetch;
    try {
      await tab2.press("停止");
    } finally {
      globalThis.fetch = origFetch2;
    }
    await tab2.reload();
    assert.equal(tab2.box(), "", "must NOT restore stashed prompt when server already saved a new version");
  });

  test(`R2-2 (${kind}): when DELETE /lock hangs and AI finishes (done) or errors, Send button is immediately enabled and late DELETE response is ignored`, async () => {
    const tab = await openTab(kind, has(kind), { lang: "zh" });
    await tab.type("写一段文案");

    const sse = sseStream();
    let resolveDelete!: (r: Response) => void;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith("/chat") && init?.method === "POST") {
        sse.send("turn", { messageId: "m1", token: "2026-12-31T10:05:00.000Z" });
        return sse.response;
      }
      if (u.endsWith("/lock") && init?.method === "DELETE") {
        return await new Promise<Response>((r) => { resolveDelete = r; });
      }
      return origFetch(url, init);
    }) as typeof fetch;

    let stopPromise: Promise<void> | null = null;
    try {
      await tab.send();
      await new Promise((r) => setTimeout(r, 20));
      stopPromise = tab.press("停止");
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(tab.disabled("正在停止"), true);

      sse.send("reply", { text: "写好了" });
      sse.send("done", { markdown: "# Updated\n", mark: "m2", data: { values: {}, charts: {} }, notices: [], versionId: "v2" });
      sse.close();
      await new Promise((r) => setTimeout(r, 80));

      await tab.type("下一句");
      assert.throws(() => tab.button("停止"));
      assert.equal(tab.canSend(), true, "Send button must be enabled immediately after AI finishes");

      // Late DELETE /lock response must NOT alter UI or composer
      resolveDelete?.(Response.json({ stopped: true, versionId: kind === "page" ? "v1" : null, changedAt: "2026-01-01T00:00:00.000Z", message: null }));
      await stopPromise?.catch(() => {});
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(tab.box(), "下一句");
      assert.equal(tab.text().includes("已停止"), false);
      assert.equal(tab.text().includes("未能停止"), false);
      assert.equal(tab.canSend(), true);
    } finally {
      resolveDelete?.(Response.json({ stopped: false, versionId: "v2", changedAt: "2099-01-01T00:00:00.000Z", message: null }));
      await stopPromise?.catch(() => {});
      globalThis.fetch = origFetch;
    }

    // Also verify when AI errors while DELETE /lock is hanging
    const tabErr = await openTab(kind, has(kind), { lang: "zh" });
    await tabErr.type("出错测试");
    const sseErr = sseStream();
    let resolveDeleteErr!: (r: Response) => void;
    const origFetchErr = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith("/chat") && init?.method === "POST") {
        sseErr.send("turn", { messageId: "m1", token: "2026-12-31T10:05:00.000Z" });
        return sseErr.response;
      }
      if (u.endsWith("/lock") && init?.method === "DELETE") {
        return await new Promise<Response>((r) => { resolveDeleteErr = r; });
      }
      return origFetchErr(url, init);
    }) as typeof fetch;
    let stopErrPromise: Promise<void> | null = null;
    try {
      await tabErr.send();
      await new Promise((r) => setTimeout(r, 20));
      stopErrPromise = tabErr.press("停止");
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(tabErr.disabled("正在停止"), true);

      sseErr.send("error", { message: { code: "turn.failed" } });
      sseErr.close();
      await new Promise((r) => setTimeout(r, 80));

      await tabErr.type("重试一句");
      assert.equal(tabErr.canSend(), true, "Send button must be enabled immediately after AI errors");

      resolveDeleteErr?.(Response.json({ stopped: true, versionId: kind === "page" ? "v1" : null, changedAt: "2026-01-01T00:00:00.000Z", message: null }));
      await stopErrPromise?.catch(() => {});
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(tabErr.box(), "重试一句");
      assert.equal(tabErr.text().includes("已停止"), false);
      assert.equal(tabErr.canSend(), true);
    } finally {
      resolveDeleteErr?.(Response.json({ stopped: false, versionId: kind === "page" ? "v1" : null, changedAt: "2026-01-01T00:00:00.000Z", message: null }));
      await stopErrPromise?.catch(() => {});
      globalThis.fetch = origFetchErr;
    }

    // Also verify when AI replies with `answered` while DELETE /lock is hanging (slides-only SSE event)
    if (kind === "slides") {
      const tabAns = await openTab(kind, has(kind), { lang: "zh" });
      await tabAns.type("问答测试");
      const sseAns = sseStream();
      let resolveDeleteAns!: (r: Response) => void;
      const origFetchAns = globalThis.fetch;
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        if (u.endsWith("/chat") && init?.method === "POST") {
          sseAns.send("turn", { messageId: "m1", token: "2026-12-31T10:05:00.000Z" });
          return sseAns.response;
        }
        if (u.endsWith("/lock") && init?.method === "DELETE") {
          return await new Promise<Response>((r) => { resolveDeleteAns = r; });
        }
        return origFetchAns(url, init);
      }) as typeof fetch;
      let stopAnsPromise: Promise<void> | null = null;
      try {
        await tabAns.send();
        await new Promise((r) => setTimeout(r, 20));
        stopAnsPromise = tabAns.press("停止");
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(tabAns.disabled("正在停止"), true);

        sseAns.send("answered", { message: { id: "a1", role: "assistant", content: "直接回答", createdAt: "2026-12-31T10:00:05.000Z" } });
        sseAns.close();
        await new Promise((r) => setTimeout(r, 80));

        await tabAns.type("继续问");
        assert.equal(tabAns.canSend(), true, "Send button must be enabled immediately after AI answers");

        resolveDeleteAns?.(Response.json({ stopped: true, versionId: null, changedAt: "2026-01-01T00:00:00.000Z", message: null }));
        await stopAnsPromise?.catch(() => {});
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(tabAns.box(), "继续问");
        assert.equal(tabAns.text().includes("已停止"), false);
        assert.equal(tabAns.canSend(), true);
      } finally {
        resolveDeleteAns?.(Response.json({ stopped: false, versionId: null, changedAt: "2026-01-01T00:00:00.000Z", message: null }));
        await stopAnsPromise?.catch(() => {});
        globalThis.fetch = origFetchAns;
      }
    }
  });

  test(`R2-2B (${kind}): DELETE /lock times out after 10s -> shows 未能停止 and Stop button can be clicked again`, async () => {
    setStopTimeoutMs(250);
    const tab = await openTab(kind, has(kind), { lang: "zh" });
    await tab.type("超时测试");

    const sse = sseStream();
    let calls = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith("/chat") && init?.method === "POST") {
        sse.send("turn", { messageId: "m1", token: "2026-12-31T10:05:00.000Z" });
        return sse.response;
      }
      if (u.endsWith("/lock") && init?.method === "DELETE") {
        calls++;
        if (calls === 1) return await new Promise<Response>(() => {}); // black hole
        return Response.json({ stopped: true, versionId: kind === "page" ? "v1" : null, changedAt: "2026-01-01T00:00:00.000Z", message: null });
      }
      return origFetch(url, init);
    }) as typeof fetch;

    try {
      await tab.send();
      await new Promise((r) => setTimeout(r, 20));
      await tab.press("停止");
      assert.equal(tab.disabled("正在停止"), true);
      await tab.does(() => new Promise((r) => setTimeout(r, 320)));
      assert.ok(tab.text().includes("未能停止"), "must show 未能停止 on timeout");
      assert.equal(tab.disabled("停止"), false, "Stop button must be clickable again after timeout");

      // Retry Stop succeeds
      await tab.press("停止");
      assert.ok(tab.text().includes("已停止"));
      assert.equal(tab.box(), "超时测试");
      assert.equal(tab.canSend(), true);
    } finally {
      setStopTimeoutMs(DEFAULT_STOP_TIMEOUT_MS);
      try { sse.close(); } catch {}
      globalThis.fetch = origFetch;
    }
  });

  test(`R2-3 (${kind}): clicking Stop before SSE turn token arrives does NOT falsely claim 已停止, waits for token, then sends DELETE /lock`, async () => {
    const tab = await openTab(kind, has(kind), { lang: "zh" });
    await tab.type("刚发出去就点停");

    const sse = sseStream();
    let deleteToken: string | null = null;
    let chatAborted = false;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith("/chat") && init?.method === "POST") {
        init.signal?.addEventListener("abort", () => { chatAborted = true; });
        return sse.response;
      }
      if (u.endsWith("/lock") && init?.method === "DELETE") {
        const body = JSON.parse(String(init.body ?? "{}")) as { token?: string };
        deleteToken = body.token ?? null;
        return Response.json({
          stopped: true,
          versionId: kind === "page" ? "v1" : null,
          changedAt: "2026-01-01T00:00:00.000Z",
          message: null,
        });
      }
      return origFetch(url, init);
    }) as typeof fetch;

    try {
      await tab.send();
      await tab.press("停止");

      assert.equal(tab.text().includes("已停止"), false, "must NOT falsely claim 已停止 before server confirms");
      assert.equal(chatAborted, false, "must NOT abort POST /chat before token arrives");
      assert.equal(tab.disabled("正在停止"), true, "must stay in stopping state waiting for token");

      // Now server emits `turn` with token -> client must immediately send DELETE /lock with that token
      await tab.does(() => { sse.send("turn", { messageId: "m1", token: "2026-12-31T10:05:00.123Z" }); });

      assert.equal(deleteToken, "2026-12-31T10:05:00.123Z");
      assert.ok(tab.text().includes("已停止"));
      assert.equal(tab.box(), "刚发出去就点停");
      assert.equal(tab.canSend(), true);
    } finally {
      try { sse.close(); } catch {}
      globalThis.fetch = origFetch;
    }
  });

  test(`R2-3B (${kind}): clicking Stop before turn token -> POST /chat rejected (500) restores prompt & clears stopping`, async () => {
    const tab = await openTab(kind, { ...has(kind), files: { "f-a.pdf": "a.pdf" } }, { lang: "zh" });
    await tab.attach("a.pdf");
    await tab.uploaded();
    await tab.type("被拒绝的一轮");

    let rejectChat!: (r: Response) => void;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith("/chat") && init?.method === "POST") {
        return await new Promise<Response>((r) => { rejectChat = r; });
      }
      return origFetch(url, init);
    }) as typeof fetch;

    try {
      await tab.send();
      await tab.press("停止");
      assert.equal(tab.disabled("正在停止"), true);

      await tab.does(() => { rejectChat(new Response("err", { status: 500 })); });
      assert.equal(tab.box(), "被拒绝的一轮");
      assert.ok(tab.text().includes("a.pdf"));
      assert.ok(tab.text().includes("已停止"));
      assert.equal(tab.canSend(), true);
    } finally {
      globalThis.fetch = origFetch;
    }
    tab.answers.push({
      events: [
        { event: "turn", data: { messageId: "m2", token: "2026-12-31T10:10:00.000Z" } },
        { event: "reply", data: { text: "OK" } },
        { event: "done", data: { markdown: "# Cover\n", mark: "m2", data: { values: {}, charts: {} }, notices: [], versionId: "v2" } },
      ],
    });
    await tab.send();
    assert.deepEqual((tab.requests.at(-1) as { attachments: string[] }).attachments, ["f-a.pdf"]);
  });

  test(`R2-3C (${kind}): clicking Stop before turn token -> POST /chat network drops -> probes GET /lock (mine -> DELETE; free -> 未能停止, never guesses 已停止)`, async () => {
    // Subcase 1: POST /chat drops, GET /lock finds our lock -> sends DELETE /lock -> stops cleanly
    const tab1 = await openTab(kind, has(kind), { lang: "zh" });
    await tab1.type("断线后查到自己的锁");
    let dropChat1!: (e: Error) => void;
    let lockGetCount1 = 0;
    let deleteToken1: string | null = null;
    const origFetch1 = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith("/chat") && init?.method === "POST") {
        return await new Promise<Response>((_, rej) => { dropChat1 = rej; });
      }
      if (u.endsWith("/lock") && init?.method === "DELETE") {
        deleteToken1 = (JSON.parse(String(init.body ?? "{}")) as { token?: string }).token ?? null;
        return Response.json({ stopped: true, versionId: kind === "page" ? "v1" : null, changedAt: "2026-01-01T00:00:00.000Z", message: null });
      }
      if (u.endsWith("/lock")) {
        lockGetCount1++;
        if (lockGetCount1 === 1) return Response.json({ state: "free", versionId: kind === "page" ? "v1" : null });
        return Response.json({ state: "mine", elapsedMs: 100, token: "2026-12-31T10:05:00.456Z", versionId: kind === "page" ? "v1" : null });
      }
      return origFetch1(url, init);
    }) as typeof fetch;
    try {
      await tab1.send();
      await tab1.press("停止");
      assert.equal(tab1.disabled("正在停止"), true);

      await tab1.does(() => { dropChat1(new TypeError("Failed to fetch")); });
      assert.equal(deleteToken1, "2026-12-31T10:05:00.456Z");
      assert.ok(tab1.text().includes("已停止"));
      assert.equal(tab1.box(), "断线后查到自己的锁");
      assert.equal(tab1.canSend(), true);
    } finally {
      globalThis.fetch = origFetch1;
    }

    // Subcase 2: POST /chat drops, GET /lock returns free (unchanged) -> NEVER guesses 已停止, shows 未能停止, restores prompt, Send usable
    const tab2 = await openTab(kind, has(kind), { lang: "zh" });
    await tab2.type("断线后查不清");
    let dropChat2!: (e: Error) => void;
    const origFetch2 = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith("/chat") && init?.method === "POST") {
        return await new Promise<Response>((_, rej) => { dropChat2 = rej; });
      }
      if (u.endsWith("/lock")) {
        return Response.json({ state: "free", versionId: kind === "page" ? "v1" : null, changedAt: "2026-01-01T00:00:00.000Z" });
      }
      return origFetch2(url, init);
    }) as typeof fetch;
    try {
      await tab2.send();
      await tab2.press("停止");
      await tab2.does(() => { dropChat2(new TypeError("Failed to fetch")); });
      assert.equal(tab2.text().includes("已停止"), false, "must NEVER guess 已停止 when uncertain");
      assert.ok(tab2.text().includes("未能停止"), "must show 未能停止 when uncertain");
      assert.equal(tab2.box(), "断线后查不清");
      assert.equal(tab2.canSend(), true);
    } finally {
      globalThis.fetch = origFetch2;
    }
  });

  test(`R2-3D (${kind}): clicking Stop before turn token -> black-hole POST /chat times out after 10s -> shows 未能停止 and Stop stays clickable`, async () => {
    setStopTimeoutMs(60);
    const tab = await openTab(kind, has(kind), { lang: "zh" });
    await tab.type("黑洞测试");
    tab.answers.push("never");
    try {
      await tab.send();
      await tab.press("停止");
      assert.equal(tab.disabled("正在停止"), true);
      await tab.does(() => new Promise((r) => setTimeout(r, 90)));
      assert.equal(tab.text().includes("已停止"), false);
      assert.ok(tab.text().includes("未能停止"));
      assert.equal(tab.disabled("停止"), false);
    } finally {
      setStopTimeoutMs(DEFAULT_STOP_TIMEOUT_MS);
    }
  });

  test(`R2-4 (${kind}): clicking Stop during saving phase -> respects server outcome (stopped vs already saved)`, async () => {
    const tab = await openTab(kind, has(kind), { lang: "zh" });
    await tab.type("保存中点停止");
    const sse = sseStream();
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith("/chat") && init?.method === "POST") {
        sse.send("turn", { messageId: "m1", token: "2026-12-31T10:05:00.000Z" });
        sse.send("saving", {});
        return sse.response;
      }
      if (u.endsWith("/lock") && init?.method === "DELETE") {
        return Response.json({ stopped: true, versionId: kind === "page" ? "v1" : null, changedAt: "2026-01-01T00:00:00.000Z", message: null });
      }
      return origFetch(url, init);
    }) as typeof fetch;
    try {
      await tab.send();
      await tab.press("停止");
      assert.ok(tab.text().includes("已停止"));
      assert.equal(tab.box(), "保存中点停止");
      assert.equal(tab.canSend(), true);
    } finally {
      try { sse.close(); } catch {}
      globalThis.fetch = origFetch;
    }
  });
}

test("R2-5 (slides): clicking Stop while draft.saved() is still running (before POST /chat) cancels immediately without sending POST /chat", async () => {
  // Open a tab first so test-studio initializes the DOM/window/localStorage globals
  await openTab("slides", { markdown: "# Cover\n" }, { lang: "zh" });

  let resolveDraft!: (ok: boolean) => void;
  let chatCalled = false;
  let deleteCalled = false;
  let restoredText = "";
  let restoredFiles: { id: string; name: string }[] = [];
  let turnActive = false;
  let latestStop: ReturnType<typeof useTurnStop> | null = null;
  let startSend!: () => Promise<void>;

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).endsWith("/chat")) chatCalled = true;
    if (String(url).endsWith("/lock") && init?.method === "DELETE") deleteCalled = true;
    return origFetch(url, init);
  }) as typeof fetch;

  function Harness() {
    const [stopping, setStopping] = useState(false);
    const [messages, setMessages] = useState<{ id: string; role: "user" | "assistant"; content: string; slideIndex: number | null; attachments: { id: string; name: string }[] }[]>([]);
    const [lock, setLock] = useState<LockView>({ state: "free", versionId: null });
    const chatAbort = useRef<AbortController | null>(null);
    const turnStop = useTurnStop({
      kind: "slides",
      deckId: "deck-prestart-test",
      userId: "u-prestart",
      canEdit: true,
      stopping,
      setStopping,
      messages,
      files: { "f-a": "a.pdf" },
      lock,
      setLock,
      versionId: null,
      getChangedAt: () => "2026-01-01T00:00:00.000Z",
      onNewVersion: () => {},
      setTurnNull: () => { turnActive = false; },
      setTurnErrorNull: () => {},
      setMessages,
      restoreText: (text) => { restoredText = text; },
      restoreAttachments: (files) => { restoredFiles = files.map((f) => ({ id: f.id, name: f.name })); },
      chatAbort,
      refresh: () => {},
    });
    latestStop = turnStop;
    startSend = async () => {
      turnActive = true;
      const entry = turnStop.beginTurn({
        message: "草稿保存中就取消",
        attachments: [{ id: "f-a", name: "a.pdf" }],
        before: [],
        preStart: true,
      });
      const ok = await new Promise<boolean>((r) => { resolveDraft = r; });
      if (!turnStop.isActive(entry)) return;
      if (ok) {
        turnStop.markStarted(entry);
        await fetch("/api/slides/deck-prestart-test/chat", { method: "POST" });
      }
    };
    return null;
  }

  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => { root.render(createElement(Harness)); });
    let sendPromise!: Promise<void>;
    await act(async () => { sendPromise = startSend(); });
    assert.equal(turnActive, true);

    // Click Stop while draft.saved() is still pending (preStart: true)
    await act(async () => { await latestStop!.stopTurn(); });
    resolveDraft(true);
    await sendPromise;

    assert.equal(chatCalled, false, "POST /chat must NOT be called when stopped during draft.saved()");
    assert.equal(deleteCalled, false, "DELETE /lock must NOT be called when POST /chat was never sent");
    assert.equal(turnActive, false, "turn must be cleared immediately");
    assert.equal(latestStop!.stoppedNotice, true, "must show 已停止");
    assert.equal(restoredText, "草稿保存中就取消");
    assert.deepEqual(restoredFiles, [{ id: "f-a", name: "a.pdf" }]);
  } finally {
    await act(async () => { root.unmount(); });
    globalThis.fetch = origFetch;
  }
});

test("R3-1 (slides answered / no new version): late DELETE /lock with turnStatus=saved must NOT claim 已停止 or put prompt back", async () => {
  const baseUpdatedAt = "2026-01-01T00:00:00.000Z";
  const token = "2026-12-31T10:05:00.000Z";

  // 1. Same-tab: POST /chat sent turn(m1, token), AI finished with saveReply, DELETE /lock returns turnStatus: "saved"
  const tab = await openTab("slides", { markdown: "# Cover\n", changedAt: baseUpdatedAt }, { lang: "zh" });
  await tab.type("这页有多少个数字？");
  let sseController!: ReadableStreamDefaultController<Uint8Array>;
  const enc = new TextEncoder();
  const sseBody = new ReadableStream<Uint8Array>({ start(c) { sseController = c; } });
  let sentMessageId: string | undefined;
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith("/chat") && init?.method === "POST") {
      sseController.enqueue(enc.encode(`event: turn\ndata: ${JSON.stringify({ messageId: "m1", token })}\n\n`));
      return new Response(sseBody, { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    if (u.endsWith("/lock") && init?.method === "DELETE") {
      const body = init.body ? (JSON.parse(init.body as string) as { messageId?: string }) : {};
      sentMessageId = body.messageId;
      tab.project.messages = [
        { id: "m1", role: "user", content: "这页有多少个数字？", slideIndex: null, attachments: [] },
        { id: "a1", role: "assistant", content: "一共有 3 个数字。", slideIndex: null, attachments: [] },
      ];
      tab.project.lock = { state: "free", versionId: null, changedAt: baseUpdatedAt };
      return Response.json({
        stopped: false,
        versionId: null,
        changedAt: baseUpdatedAt,
        message: null,
        ...(body.messageId === "m1" ? { turnStatus: "saved" } : {}),
      });
    }
    return origFetch(url, init);
  }) as typeof fetch;

  try {
    await tab.send();
    await new Promise((r) => setTimeout(r, 20));
    await tab.press("停止");

    assert.equal(sentMessageId, "m1", "DELETE /lock must pass the turn's messageId");
    assert.equal(tab.text().includes("已停止"), false, "must NOT falsely claim 已停止 after saveReply");
    assert.equal(tab.box(), "", "must NOT put prompt back into composer after saveReply");
    assert.ok(tab.text().includes("一共有 3 个数字。"), "saved assistant reply must appear immediately after refresh");
    assert.equal(tab.text().includes("上次没有写完"), false, "must NOT show 上次没有写完 after saveReply");
    assert.equal(tab.text().includes("未完成"), false, "must NOT show 未完成 after saveReply");
  } finally {
    try { sseController.close(); } catch {}
    globalThis.fetch = origFetch;
  }

  // 2. Reloaded tab: first DELETE response lost while AI finished with saveReply -> retry Stop must NOT claim 已停止 or duplicate prompt
  const tab2 = await openTab("slides", {
    markdown: "# Cover\n",
    changedAt: baseUpdatedAt,
    messages: [{ id: "m1", role: "user", content: "这页有多少个数字？", slideIndex: null, attachments: [] }],
    lock: { state: "mine", elapsedMs: 2000, token, versionId: null },
  }, { lang: "zh" });

  let calls = 0;
  let retryMessageId: string | undefined;
  const origFetch2 = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).endsWith("/lock") && init?.method === "DELETE") {
      calls++;
      const body = init.body ? (JSON.parse(init.body as string) as { messageId?: string }) : {};
      if (calls === 1) {
        tab2.project.messages = [
          { id: "m1", role: "user", content: "这页有多少个数字？", slideIndex: null, attachments: [] },
          { id: "a1", role: "assistant", content: "一共有 3 个数字。", slideIndex: null, attachments: [] },
        ];
        tab2.project.lock = { state: "free", versionId: null, changedAt: baseUpdatedAt };
        throw new TypeError("Failed to fetch");
      }
      retryMessageId = body.messageId;
      return Response.json({
        stopped: false,
        versionId: null,
        changedAt: baseUpdatedAt,
        message: null,
        ...(body.messageId === "m1" ? { turnStatus: "saved" } : {}),
      });
    }
    return origFetch2(url, init);
  }) as typeof fetch;

  try {
    await tab2.press("停止");
    await tab2.press("停止");
    assert.equal(retryMessageId, "m1", "retry DELETE /lock must pass messageId from pending stop");
    assert.equal(tab2.text().includes("已停止"), false, "must NOT claim 已停止 after saveReply");
    assert.equal(tab2.box(), "", "must NOT duplicate prompt into composer");
    assert.ok(tab2.text().includes("一共有 3 个数字。"), "saved assistant reply must appear before reload");
    assert.equal(tab2.text().includes("上次没有写完"), false, "must NOT show 上次没有写完 before reload");
    assert.equal(tab2.text().includes("未完成"), false, "must NOT show 未完成 before reload");
    await tab2.reload();
    assert.ok(tab2.text().includes("一共有 3 个数字。"), "assistant reply is in chat");
    assert.equal(tab2.box(), "", "composer stays empty after reload");
  } finally {
    globalThis.fetch = origFetch2;
  }
});

test("R3-2 (slides manual edit draft.saved() before POST /chat): baseChangedAt is captured after draft.saved(), so lost DELETE response + retry restores prompt and attachments", async () => {
  await openTab("slides", { markdown: "# Cover\n" }, { lang: "zh" });
  const t0 = "2026-01-01T00:00:00.000Z";
  const t1 = "2026-01-01T00:05:00.000Z";
  let currentChangedAt = t0;
  let restoredText = "";
  let restoredFiles: { id: string; name: string }[] = [];
  let latestStop: ReturnType<typeof useTurnStop> | null = null;
  let startAndReceiveToken!: () => Promise<void>;

  let deleteCalls = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).endsWith("/lock") && init?.method === "DELETE") {
      deleteCalls++;
      if (deleteCalls === 1) throw new TypeError("Failed to fetch");
      return Response.json({ stopped: false, versionId: null, changedAt: t1, message: null });
    }
    return origFetch(url, init);
  }) as typeof fetch;

  function Harness() {
    const [stopping, setStopping] = useState(false);
    const [messages, setMessages] = useState<{ id: string; role: "user" | "assistant"; content: string; slideIndex: number | null; attachments: { id: string; name: string }[] }[]>([]);
    const [lock, setLock] = useState<LockView>({ state: "free", versionId: null });
    const chatAbort = useRef<AbortController | null>(null);
    const turnStop = useTurnStop({
      kind: "slides",
      deckId: "deck-bug3",
      userId: "u-bug3",
      canEdit: true,
      stopping,
      setStopping,
      messages,
      files: { f1: "notes.pdf" },
      lock,
      setLock,
      versionId: null,
      getChangedAt: () => currentChangedAt,
      onNewVersion: () => {},
      setTurnNull: () => {},
      setTurnErrorNull: () => {},
      setMessages,
      restoreText: (text) => { restoredText = text; },
      restoreAttachments: (files) => { restoredFiles = files; },
      chatAbort,
      refresh: () => {},
    });
    latestStop = turnStop;
    startAndReceiveToken = async () => {
      const entry = turnStop.beginTurn({ message: "把这一页排版做好看", attachments: [{ id: "f1", name: "notes.pdf" }], before: [], preStart: true });
      currentChangedAt = t1;
      turnStop.markStarted(entry);
      turnStop.onTurnToken(entry, "2026-12-31T10:05:00.000Z");
    };
    return null;
  }

  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => { root.render(createElement(Harness)); });
    await act(async () => { await startAndReceiveToken(); });
    await act(async () => { await latestStop!.stopTurn(); });
    assert.equal(latestStop!.stopFailed, true);
    await act(async () => { await latestStop!.stopTurn(); });

    assert.equal(restoredText, "把这一页排版做好看", "prompt must be restored after draft.saved() + lost DELETE response");
    assert.deepEqual(restoredFiles, [{ id: "f1", name: "notes.pdf" }], "attachment must be restored");
    assert.equal(latestStop!.stoppedNotice, true, "must show 已停止");
  } finally {
    await act(async () => { root.unmount(); });
    globalThis.fetch = origFetch;
  }
});

test("R3-3 (re-sending exact same prompt as an earlier turn): reload after lost DELETE response restores Turn 2 prompt & attachments by messageId", async () => {
  const tab = await openTab("page", {
    versionId: "v1",
    files: { f1: "brief.pdf" },
    messages: [
      { id: "m0", role: "user", content: "继续", slideIndex: null, attachments: [] },
      { id: "a0", role: "assistant", content: "已更新", slideIndex: null, attachments: [] },
      { id: "m1", role: "user", content: "继续", slideIndex: null, attachments: [{ id: "f1", name: "brief.pdf" }] },
    ],
    lock: { state: "mine", elapsedMs: 2000, token: "2026-12-31T10:05:00.000Z", versionId: "v1" },
  }, { lang: "zh" });

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).endsWith("/lock") && init?.method === "DELETE") {
      // Server stopped Turn 2 and deleted m1, then response dropped
      tab.project.messages = [
        { id: "m0", role: "user", content: "继续", slideIndex: null, attachments: [] },
        { id: "a0", role: "assistant", content: "已更新", slideIndex: null, attachments: [] },
      ];
      tab.project.lock = { state: "free", versionId: "v1" };
      throw new TypeError("Failed to fetch");
    }
    return origFetch(url, init);
  }) as typeof fetch;

  try {
    await tab.press("停止");
  } finally {
    globalThis.fetch = origFetch;
  }

  await tab.reload();
  assert.equal(tab.box(), "继续", "Turn 2 prompt must be restored on reload even when Turn 1 had the same text");
  assert.ok(tab.text().includes("brief.pdf"), "Turn 2 attachment must be restored on reload");
});

for (const kind of ["page", "slides"] as const) {
  test(`R3-4 (${kind}): reload after lost DELETE response still restores stopped prompt & attachments when a colleague saved a newer version`, async () => {
    const tab = await openTab(
      kind,
      {
        ...has(kind),
        files: { f1: "brief.pdf" },
        messages: [{ id: "m1", role: "user", content: "我的原话", slideIndex: null, attachments: [{ id: "f1", name: "brief.pdf" }] }],
        lock: { state: "mine", elapsedMs: 2000, token: "2026-12-31T10:05:00.000Z", versionId: kind === "page" ? "v1" : null },
      },
      { lang: "zh" },
    );

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith("/lock") && init?.method === "DELETE") {
        // Server stopped m1 (deleted it), response dropped, and colleague saved a newer version before reload
        tab.project.messages = [
          { id: "m2", role: "user", content: "同事的改动", slideIndex: null, attachments: [] },
          { id: "a2", role: "assistant", content: "同事新版已保存", slideIndex: null, attachments: [] },
        ];
        tab.project.versionId = kind === "page" ? "v2" : null;
        tab.project.changedAt = "2099-01-01T00:00:00.000Z";
        tab.project.lock = { state: "free", versionId: kind === "page" ? "v2" : null, changedAt: "2099-01-01T00:00:00.000Z" };
        throw new TypeError("Failed to fetch");
      }
      return origFetch(url, init);
    }) as typeof fetch;

    try {
      await tab.press("停止");
    } finally {
      globalThis.fetch = origFetch;
    }

    await tab.reload();
    assert.equal(tab.box(), "我的原话", "stopped prompt must be restored even when a colleague saved a newer version before reload");
    assert.ok(tab.text().includes("brief.pdf"), "stopped attachment must be restored even when a colleague saved a newer version before reload");
  });
}

for (const status of [401, 403] as const) {
  test(`DELETE /lock returning ${status} shows 未能停止 and keeps prompt & attachments intact`, async () => {
    const tab = await openTab("page", { versionId: "v1", files: { "f-a.pdf": "a.pdf" } }, { lang: "zh" });
    await tab.attach("a.pdf");
    await tab.uploaded();
    await tab.type("请保留这句话和附件");
    let sseController!: ReadableStreamDefaultController<Uint8Array>;
    const enc = new TextEncoder();
    const sseBody = new ReadableStream<Uint8Array>({ start(c) { sseController = c; } });
    let deleteCalls = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith("/chat") && init?.method === "POST") {
        sseController.enqueue(enc.encode(`event: turn\ndata: ${JSON.stringify({ messageId: "m-auth", token: "2026-12-31T10:05:00.000Z" })}\n\n`));
        return new Response(sseBody, { status: 200, headers: { "content-type": "text/event-stream" } });
      }
      if (u.endsWith("/lock") && init?.method === "DELETE") {
        deleteCalls++;
        if (deleteCalls === 1) return Response.json({ error: status === 401 ? "unauthorized" : "forbidden" }, { status });
        return Response.json({ stopped: true, versionId: "v1", changedAt: "2026-01-01T00:00:00.000Z", message: null });
      }
      return origFetch(url, init);
    }) as typeof fetch;

    try {
      await tab.send();
      await new Promise((r) => setTimeout(r, 20));
      await tab.press("停止");

      assert.ok(tab.text().includes("未能停止"), `status ${status}: must show 未能停止`);
      assert.equal(tab.text().includes("已停止"), false, `status ${status}: must NOT claim 已停止`);
      assert.equal(tab.disabled("停止"), false, `status ${status}: Stop button remains enabled to retry`);

      // Retrying once session/permission is restored recovers the exact prompt and attachment
      await tab.press("停止");
      assert.equal(tab.box(), "请保留这句话和附件");
      assert.ok(tab.text().includes("a.pdf"), "attachment must still be preserved");
      assert.ok(tab.text().includes("已停止"));
    } finally {
      try { sseController.close(); } catch {}
      globalThis.fetch = origFetch;
    }
  });
}
