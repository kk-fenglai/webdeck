// Temporary: one running copy of the site's code, from the source in TREE, with its own connections. harness.mts starts it.
import { pathToFileURL } from "node:url";

const { TREE } = process.env as Record<string, string>;
const SITE = "http://localhost:3000";
process.env.RESEND_API_KEY = "fake";
process.env.NEXT_PUBLIC_APP_URL = SITE;
globalThis.fetch = (async () => Response.json({ id: "1" })) as typeof fetch;

const load = (file: string) => import(pathToFileURL(`${TREE}/apps/web/${file}`).href);
const { actAs, form } = await load("lib/test-session.ts") as typeof import("../../apps/web/lib/test-session");
const { NextRequest } = await import("next/server"); // after test-session, which prepares what Next expects to find when it is loaded
const login = await load("app/(auth)/login/actions.ts") as typeof import("../../apps/web/app/(auth)/login/actions");
const account = await load("app/(admin)/settings/account/actions.ts") as typeof import("../../apps/web/app/(admin)/settings/account/actions");
const tokens = await load("app/(admin)/settings/token-actions.ts") as typeof import("../../apps/web/app/(admin)/settings/token-actions");
const link = await load("app/api/account/first-link/route.ts") as typeof import("../../apps/web/app/api/account/first-link/route");
const { currentUser } = await load("lib/tenant.ts") as typeof import("../../apps/web/lib/tenant");

const on = <T,>(session: string, run: () => Promise<T>) => actAs("", run, { session, cookies: { lang: "zh" } });
const asks = {
  /** Signs in with a password: the cookie, or "". */
  signIn: async (email: string, password: string) => { const { to, session } = await on("", () => login.passwordLogin(null, form({ email, password }))); return to ? session : ""; },
  who: async (session: string) => (await on(session, () => currentUser())).value?.id ?? "",
  /** Presses the button of the page that asks for a new password: where that leads. */
  save: async (email: string, token: string, password: string) => (await on("", () => link.POST(new NextRequest(`${SITE}/api/account/first-link`, { method: "POST", body: form({ email, token, next: "/home", password, confirm: password }) })))).value!.headers.get("location")!,
  change: async (session: string, current: string, password: string) => { const { to } = await on(session, () => account.setPassword(form({ current, password, confirm: password }))); return to!.pathname + to!.search; },
  move: async (session: string, current: string, email: string) => { const { to } = await on(session, () => account.requestEmailChange(form({ current, email }))); return to!.pathname + to!.search; },
  connect: async (session: string, org: string) => { const { value, to } = await on(session, () => tokens.createApiToken(org, "late")); return value?.ok ? "made" : to?.pathname ?? "refused"; },
};
export type Asks = typeof asks;

process.on("message", async ({ id, ask, args }: { id: number; ask: keyof Asks; args: string[] }) => {
  try { process.send!({ id, value: await (asks[ask] as (...a: string[]) => Promise<unknown>)(...args) }); }
  catch (e) { process.send!({ id, error: String((e as Error).stack ?? e) }); }
});
process.on("disconnect", () => process.exit(0));
process.send!({ ready: true });
