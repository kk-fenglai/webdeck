// Temporary: one running copy of the site's code, from the source in TREE, with its own connections. harness.mts starts it.
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";

const { TREE } = process.env as Record<string, string>;
process.env.RESEND_API_KEY = "fake";
process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
globalThis.fetch = (async () => { throw new Error("nothing may be sent from here"); }) as typeof fetch;

const load = (file: string) => import(pathToFileURL(`${TREE}/apps/web/${file}`).href);
const { actAs, form } = await load("lib/test-session.ts") as typeof import("../../apps/web/lib/test-session");
const login = await load("app/(auth)/login/actions.ts") as typeof import("../../apps/web/app/(auth)/login/actions");
const tries = existsSync(`${TREE}/apps/web/lib/password-tries.ts`) ? await load("lib/password-tries.ts") as typeof import("../../apps/web/lib/password-tries") : null;

export type Sum = { asked: number; wrong: number; right: number; wait: number };
const asks = {
  /** Uses the sign-in form: "in", or what it says. */
  signIn: async (email: string, password: string, from: string): Promise<string> => {
    const { value, to } = await actAs("", () => login.passwordLogin(null, form({ email, password })), { session: "", headers: { "x-forwarded-for": from }, cookies: { lang: "zh" } });
    return to ? "in" : value!.error;
  },
  /** Many passwords at the moment `at`, and how many of them were compared at all. */
  many: async (at: string, door: string, id: string, from: string, times: string, kind: string): Promise<Sum> => {
    const headers = new Headers({ "x-forwarded-for": from });
    let asked = 0;
    const late = Date.now() - Number(at);
    if (late > 0) throw new Error(`${late} ms too late`);
    await new Promise((r) => setTimeout(r, -late));
    const all = await Promise.all(Array.from({ length: Number(times) }, () => tries!.tryPassword({ door: door as "account" | "link", id, headers }, async () => { asked++; await new Promise((r) => setTimeout(r, 60)); return kind === "right"; })));
    return { asked, wrong: all.filter((x) => x === "wrong").length, right: all.filter((x) => x === "right").length, wait: all.filter((x) => typeof x === "object").length };
  },
};
export type Asks = typeof asks;

process.on("message", async ({ id, ask, args }: { id: number; ask: keyof Asks; args: string[] }) => {
  try { process.send!({ id, value: await (asks[ask] as (...a: string[]) => Promise<unknown>)(...args) }); }
  catch (e) { process.send!({ id, error: String((e as Error).stack ?? e) }); }
});
process.on("disconnect", () => process.exit(0));
process.send!({ ready: true });
