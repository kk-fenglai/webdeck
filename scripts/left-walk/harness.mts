// Temporary: runs a checkout's own route handlers without a Next server, as Next does: with the request's cookies, and what a route left for after the answer.
import "next/dist/server/node-environment-baseline";
import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { ResponseCookies } from "next/dist/server/web/spec-extension/cookies";
import { NextRequest } from "next/server";

export type Route = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<Response>;

/** The answer, and what is done once it was given. */
export async function run(route: unknown, url: string, params: Record<string, string>, init: { method: string; headers: Headers; body?: string }): Promise<{ res: Response; after: Promise<unknown> }> {
  const { headers } = init, cookies = new ResponseCookies(new Headers()), later: unknown[] = [];
  for (const [name, value] of (headers.get("cookie") ?? "").split("; ").filter(Boolean).map((c) => [c.slice(0, c.indexOf("=")), c.slice(c.indexOf("=") + 1)])) cookies.set(name, decodeURIComponent(value));
  const request = { type: "request", phase: "action", headers, cookies, mutableCookies: cookies, userspaceMutableCookies: cookies };
  const work = { route: new URL(url).pathname, incrementalCache: {}, afterContext: { after: (task: unknown) => { later.push(typeof task === "function" ? task() : task); } } };
  const res = await workAsyncStorage.run(work as never, () => workUnitAsyncStorage.run(request as never, () => (route as Route)(new NextRequest(url, init), { params: Promise.resolve(params) as Promise<never> })));
  return { res, after: Promise.all(later) };
}
