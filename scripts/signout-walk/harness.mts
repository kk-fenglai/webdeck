// Temporary: starts copies of the site's code (device.mts), each a process with its own connections, and counts checks.
import { fork } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { Asks } from "./device.mts";

export type Driver = "pg" | "neon";
export const HERE = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
export const { Pool, Client } = createRequire(`${HERE}/apps/web/package.json`)("pg") as typeof import("pg");
export type Site = Asks & { stop: () => void };

/** The site's code from `tree`, running. */
export async function start(tree: string, driver: Driver, database = process.env.DATABASE_URL!): Promise<Site> {
  const child = fork(fileURLToPath(new URL("device.mts", import.meta.url)), {
    execArgv: ["--import", "tsx"], stdio: ["ignore", "pipe", "pipe", "ipc"],
    env: { ...process.env, TREE: tree, DRIVER: driver, DATABASE_URL: database, TSX_TSCONFIG_PATH: `${tree}/apps/web/tsconfig.json` },
  });
  let printed = "", asked = 0;
  for (const out of [child.stdout!, child.stderr!]) out.on("data", (d) => { printed = (printed + d).slice(-4000); });
  const waiting = new Map<number, { resolve: (v: never) => void; reject: (e: Error) => void }>();
  await new Promise<void>((resolve, reject) => {
    child.on("message", (m: { ready?: true; id: number; value?: unknown; error?: string }) => {
      if (m.ready) return resolve();
      const w = waiting.get(m.id)!;
      waiting.delete(m.id);
      if (m.error) w.reject(new Error(`${m.error}\n${printed}`)); else w.resolve(m.value as never);
    });
    child.on("exit", (code) => {
      const e = new Error(`the site's code ended with ${code}\n${printed}`);
      reject(e);
      for (const w of waiting.values()) w.reject(e);
    });
  });
  const ask = (name: string) => (...args: string[]) => new Promise((resolve, reject) => { waiting.set(++asked, { resolve, reject }); child.send({ id: asked, ask: name, args }); });
  return new Proxy({}, { get: (_, name) => (name === "then" ? undefined : name === "stop" ? () => child.disconnect() : ask(String(name))) }) as Site;
}

export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * With `control` the code runs without its comparison of versions: a check that is there for that comparison (`guards`) has to be red
 * then, and every other one green.
 */
export function checks(name: string, expected: number, control = false) {
  let ran = 0, passed = 0;
  return {
    check(what: string, ok: boolean, more: unknown = "", guards = false) {
      ran++;
      const right = control && guards ? !ok : ok;
      if (right) passed++;
      console.log(`${right ? "ok  " : "FAIL"} ${name}: ${control && guards ? `red without the comparison: ${what}` : what}`, right ? "" : JSON.stringify(more)?.slice(0, 1200));
    },
    note: (what: string) => console.log(`note ${name}: ${what}`),
    end() {
      console.log(`checks (${name}): expected ${expected}, ran ${ran}, passed ${passed}`);
      process.exit(ran === expected && passed === expected ? 0 : 1);
    },
  };
}
