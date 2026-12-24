// Temporary: one running copy of the site's code, from the source in TREE. harness.mts starts it and passes on what a browser asks.
// With DRIVER=neon the site picks the driver it uses in production, which sends each query over HTTP. This process answers in the place
// of Neon's service: it runs the query on the same PostgreSQL and gives back rows and errors in the form that driver reads.
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const { TREE, DRIVER, DATABASE_URL: REAL } = process.env as Record<string, string>;
const SITE = "http://localhost:3000", COOKIE = "authjs.session-token", NEON = "https://api.walk.neon.build/sql";
let overHttp = 0;
process.env.RESEND_API_KEY = "fake";
process.env.NEXT_PUBLIC_APP_URL = SITE;

const ERROR_FIELDS = ["severity", "code", "detail", "hint", "position", "internalPosition", "internalQuery", "where", "schema", "table", "column", "dataType", "constraint", "file", "line", "routine"];
if (DRIVER === "neon") {
  const { Pool } = createRequire(`${TREE}/apps/web/package.json`)("pg") as typeof import("pg");
  const pool = new Pool({ connectionString: REAL, max: 5 });
  process.env.DATABASE_URL = "postgres://walk:walk@made-up.walk.neon.build/walk";
  const asText = { getTypeParser: () => (v: unknown) => v };
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const to = url instanceof Request ? url.url : String(url);
    if (to !== NEON) throw new Error(`nothing may be sent to ${new URL(to).origin}`);
    overHttp++;
    const { query, params } = JSON.parse(String(init?.body));
    try {
      const { command, rowCount, rows, fields } = await pool.query({ text: query, values: params, rowMode: "array", types: asText } as never);
      return Response.json({ command, rowCount, rows, fields });
    } catch (e) {
      const error = e as Error & Record<string, unknown>;
      return Response.json({ message: error.message, ...Object.fromEntries(ERROR_FIELDS.map((f) => [f, error[f] ?? null])) }, { status: 400 });
    }
  }) as typeof fetch;
} else globalThis.fetch = (async (url: string | URL | Request) => { throw new Error(`nothing may be sent to ${new URL(url instanceof Request ? url.url : String(url)).origin}`); }) as typeof fetch;

const load = (file: string) => import(pathToFileURL(`${TREE}/apps/web/${file}`).href);
const { actAs, form } = await load("lib/test-session.ts") as typeof import("../../apps/web/lib/test-session");
const login = await load("app/(auth)/login/actions.ts") as typeof import("../../apps/web/app/(auth)/login/actions");
const account = await load("app/(admin)/settings/account/actions.ts") as typeof import("../../apps/web/app/(admin)/settings/account/actions");
const tenant = await load("lib/tenant.ts") as typeof import("../../apps/web/lib/tenant");
const auth = await load("lib/auth.ts") as typeof import("../../apps/web/lib/auth");
const api = await load("lib/api-auth.ts") as typeof import("../../apps/web/lib/api-auth");
const { NextRequest } = createRequire(`${TREE}/apps/web/package.json`)("next/server") as typeof import("next/server");

export type Answer = { session: string; to: string | null; says: string | null };
const on = async (session: string, run: () => Promise<unknown>): Promise<Answer> => {
  const { value, to, session: held } = await actAs("", run, { session, cookies: { lang: "zh" } });
  return { session: held, to: to ? to.pathname + to.search : null, says: (value as { error?: string } | null | undefined)?.error ?? null };
};
const asks = {
  register: (email: string, password: string) => on("", () => login.register(null, form({ email, name: "", password, confirm: password }))),
  login: (email: string, password: string) => on("", () => login.passwordLogin(null, form({ email, password }))),
  change: (session: string, current: string, password: string) => on(session, () => account.setPassword(form({ current, password, confirm: password }))),
  whoIs: async (session: string): Promise<string | null> => (await actAs("", () => tenant.currentUser(), { session })).value?.id ?? null,
  /** The cookie that comes back when a browser asks who it is, as every open page of Auth.js may. */
  renew: async (session: string): Promise<string> => {
    const res: Response = await auth.handlers.GET(new NextRequest(`${SITE}/api/auth/session`, { headers: { cookie: `${COOKIE}=${session}` } }));
    return res.headers.getSetCookie().map((c) => c.split(";")[0]).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) ?? "";
  },
  /** Whose Claude connection a token is. */
  token: async (token: string): Promise<string | null> => (await api.membershipForToken(`Bearer ${token}`))?.user.id ?? null,
  overHttp: async () => overHttp,
};
export type Asks = typeof asks;

process.on("message", async ({ id, ask, args }: { id: number; ask: keyof Asks; args: string[] }) => {
  try { process.send!({ id, value: await (asks[ask] as (...a: string[]) => Promise<unknown>)(...args) }); }
  catch (e) { process.send!({ id, error: String((e as Error).stack ?? e) }); }
});
process.on("disconnect", () => process.exit(0));
process.send!({ ready: true });
