// Imported before anything of the app by tests that run the site's own actions and routes as a signed-in person, on the
// database of ./db/test-db.
import "next/dist/server/node-environment-baseline";
import { isValidElement, type ReactNode } from "react";
import { encode } from "next-auth/jwt";
import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { ResponseCookies } from "next/dist/server/web/spec-extension/cookies";

process.env.AUTH_SECRET = "only-for-this-test";
process.env.WEBDECK_AI_MOCK = "1";
delete process.env.AUTH_URL;
const COOKIE = "authjs.session-token";

/**
 * Runs `run` as `userId`: what it returned and settled after answering, or the address it redirected to. `sent` is what else their browser sends;
 * a `session` there stands in for the sign-in made here, and "" is signed out. The `session` that comes back is what their browser holds afterwards.
 */
export async function actAs<T>(userId: string, run: () => Promise<T>, sent: { cookies?: Record<string, string>; headers?: Record<string, string>; session?: string } = {}): Promise<{ value?: T; to?: URL; session: string }> {
  const session = sent.session ?? await encode({ token: { sub: userId }, secret: process.env.AUTH_SECRET!, salt: COOKIE });
  const cookies = new ResponseCookies(new Headers());
  cookies.set(COOKIE, session);
  for (const [name, value] of Object.entries(sent.cookies ?? {})) cookies.set(name, value);
  const headers = new Headers({ ...sent.headers, host: "localhost:3000", "x-forwarded-proto": "http", cookie: `${COOKIE}=${session}` });
  const request = { type: "request", phase: "action", headers, cookies, mutableCookies: cookies, userspaceMutableCookies: cookies };
  const held = () => cookies.get(COOKIE)?.value ?? "";
  const later: unknown[] = [];
  const work = { route: "/settings", incrementalCache: {}, afterContext: { after: (task: unknown) => { later.push(typeof task === "function" ? task() : task); } } };
  try {
    const value = await workAsyncStorage.run(work as never, () => workUnitAsyncStorage.run(request as never, run));
    await Promise.all(later);
    return { value, session: held() };
  } catch (e) {
    const to = String((e as { digest?: string }).digest).match(/^NEXT_REDIRECT;\w+;(.*);\d+;$/)?.[1];
    if (!to) throw e;
    return { to: new URL(to, "http://localhost:3000"), session: held() };
  }
}

export const form = (fields: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.set(k, v); return f; };

export function shown(node: ReactNode, out: string[] = []): string[] {
  if (typeof node === "string") out.push(node);
  else if (Array.isArray(node)) node.forEach((n) => shown(n, out));
  else if (isValidElement(node)) for (const value of Object.values(node.props as Record<string, unknown>)) if (isValidElement(value) || Array.isArray(value) || typeof value === "string") shown(value as ReactNode, out);
  return out;
}
