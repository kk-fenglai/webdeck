// Temporary: a released Firefox through geckodriver, as Playwright's own one keeps focus events to itself.
import { spawn } from "node:child_process";
/* eslint-disable @typescript-eslint/no-explicit-any */
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const KEY = { Tab: "\uE004", Shift: "\uE008", Escape: "\uE00C", Enter: "\uE007" };
export async function firefox(headless: boolean, port: number) {
  const driver = spawn("geckodriver", ["-p", String(port), "--websocket-port", String(port + 1000)], { stdio: "ignore" });
  await wait(1500);
  const ask = async (method: string, path: string, body?: object) => { const r: any = await (await fetch(`http://127.0.0.1:${port}/session${path}`, { method, signal: AbortSignal.timeout(60_000), ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) })).json(); if (r.value?.error) throw new Error(`${path}: ${r.value.error} ${r.value.message}`); return r.value; };
  const made = await ask("POST", "", { capabilities: { alwaysMatch: { browserName: "firefox", "moz:firefoxOptions": { args: headless ? ["-headless"] : [] } } } });
  const s = `/${made.sessionId}`;
  const act = (actions: object[]) => ask("POST", `${s}/actions`, { actions });
  return {
    version: made.capabilities.browserVersion as string,
    open: (url: string) => ask("POST", `${s}/url`, { url }),
    run: (js: string): Promise<any> => ask("POST", `${s}/execute/sync`, { script: js, args: [] }),
    cookie: (name: string, value: string) => ask("POST", `${s}/cookie`, { cookie: { name, value } }),
    size: (width: number, height: number) => ask("POST", `${s}/window/rect`, { width, height }),
    press: (key: string, held?: string) => act([{ type: "key", id: "k", actions: [...(held ? [{ type: "keyDown", value: held }] : []), { type: "keyDown", value: key }, { type: "keyUp", value: key }, ...(held ? [{ type: "keyUp", value: held }] : [])] }]),
    click: (x: number, y: number) => act([{ type: "pointer", id: "m", parameters: { pointerType: "mouse" }, actions: [{ type: "pointerMove", duration: 0, x: Math.round(x), y: Math.round(y) }, { type: "pointerDown", button: 0 }, { type: "pause", duration: 80 }, { type: "pointerUp", button: 0 }] }]),
    clear: () => ask("DELETE", `${s}/cookie`),
    /** Runs `js` in the frame that `find` returns. */
    inFrame: async (find: string, js: string): Promise<any> => {
      await ask("POST", `${s}/frame`, { id: await ask("POST", `${s}/execute/sync`, { script: find, args: [] }) });
      if (await ask("POST", `${s}/execute/sync`, { script: "return document.querySelectorAll('iframe').length", args: [] })) await ask("POST", `${s}/frame`, { id: 0 });
      try { return await ask("POST", `${s}/execute/sync`, { script: js, args: [] }); } finally { await ask("POST", `${s}/frame`, { id: null }); }
    },
    shot: (): Promise<string> => ask("GET", `${s}/screenshot`),
    here: (): Promise<string> => ask("GET", `${s}/window`),
    another: async () => (await ask("POST", `${s}/window/new`, { type: "window" })).handle as string,
    to: (handle: string) => ask("POST", `${s}/window`, { handle }),
    end: async () => { await ask("DELETE", s).catch(() => {}); driver.kill(); },
  };
}
