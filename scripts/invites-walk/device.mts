// Temporary: one running copy of the site's code, from the source in TREE, which does what a signed-in person asks. harness.mts starts it.
import { pathToFileURL } from "node:url";

const { TREE } = process.env as Record<string, string>;
process.env.RESEND_API_KEY = "fake";
process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
globalThis.fetch = (async () => { throw new Error("nothing may be sent from here"); }) as typeof fetch;

const load = (file: string) => import(pathToFileURL(`${TREE}/apps/web/${file}`).href);
const { actAs, form } = await load("lib/test-session.ts") as typeof import("../../apps/web/lib/test-session");
const settings = await load("app/(admin)/settings/actions.ts") as typeof import("../../apps/web/app/(admin)/settings/actions");
const onboarding = await load("app/onboarding/actions.ts") as typeof import("../../apps/web/app/onboarding/actions");

/** Where the action led. */
const lead = async (user: string, run: () => Promise<unknown>) => { const { to } = await actAs(user, run, { cookies: { lang: "zh" } }); return to ? to.pathname + to.search : ""; };
const asks = {
  invite: (admin: string, org: string, email: string) => lead(admin, () => settings.invite(org, form({ email, role: "rep" }))),
  resend: (admin: string, org: string, inviteId: string) => lead(admin, () => settings.resendInvite(org, form({ inviteId }))),
  withdraw: (admin: string, org: string, inviteId: string) => lead(admin, () => settings.withdrawInvite(org, form({ inviteId }))),
  remove: (admin: string, org: string, memberId: string) => lead(admin, () => settings.removeMember(org, form({ memberId }))),
  join: (user: string, token: string) => lead(user, () => onboarding.joinTeam(form({ token, myName: "" }))),
};
export type Asks = typeof asks;

process.on("message", async ({ id, ask, args }: { id: number; ask: keyof Asks; args: string[] }) => {
  try { process.send!({ id, value: await (asks[ask] as (...a: string[]) => Promise<unknown>)(...args) }); }
  catch (e) { process.send!({ id, error: String((e as Error).stack ?? e) }); }
});
process.on("disconnect", () => process.exit(0));
process.send!({ ready: true });
