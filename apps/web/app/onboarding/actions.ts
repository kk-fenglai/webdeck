"use server";
import { redirect } from "next/navigation";
import { signOut } from "@/lib/auth";
import { CommitUnknown } from "@/lib/errors";
import { sentence } from "@/lib/i18n/errors";
import { getLang } from "@/lib/i18n/server";
import { loginUrl, onboardingUrl, safeNext } from "@/lib/next-path";
import { ACCOUNT_PAGE } from "@/lib/oauth/callback";
import { currentUser, enterSpace } from "@/lib/tenant";
import { removeUnused } from "@/lib/unused-account";
import { acceptInvite, createWorkspace } from "@/lib/workspace";

/** Why the company form came back, with what was typed in it. */
export type CompanyState = { error: string; name: string; companyName: string; myName: string } | null;

const field = (formData: FormData, name: string) => String(formData.get(name) ?? "").trim();

async function signedIn(next: string) {
  const u = await currentUser();
  if (!u) redirect(loginUrl(next));
  return u;
}
/** For someone whose account was taken away in another tab while they were at it here (haveAccount). */
const gone = (next: string) => redirect(loginUrl(next, { own: "gone" }));

/** Both ways out of the form: into the company named there, or with `skip` into a space of the person's own. */
export async function createCompany(_: CompanyState, formData: FormData): Promise<CompanyState> {
  const next = safeNext(formData.get("next")), u = await signedIn(onboardingUrl(next));
  const typed = { name: field(formData, "name"), companyName: field(formData, "companyName"), myName: field(formData, "myName") };
  const skip = formData.has("skip");
  if (!skip && !typed.name) return { error: "请填写公司名称。", ...typed };
  let made: unknown;
  try {
    made = await createWorkspace(u.id, typed.myName, skip ? { kind: "personal", lang: await getLang() } : { kind: "company", name: typed.name, publicName: typed.companyName });
  } catch (e) {
    if (e instanceof CommitUnknown) return { error: sentence(await getLang(), e.said), ...typed };
    throw e;
  }
  if (!made) gone(next);
  redirect(next);
}

/** Into the product without a company: a space of the person's own. */
export async function skipCompany(formData: FormData): Promise<void> {
  const next = safeNext(formData.get("next")), u = await signedIn(onboardingUrl(next));
  const made = await createWorkspace(u.id, field(formData, "myName"), { kind: "personal", lang: await getLang() }).catch((e) => {
    if (e instanceof CommitUnknown) {
      const to = onboardingUrl(next);
      redirect(`${to}${to.includes("?") ? "&" : "?"}unsure=1`);
    }
    throw e;
  });
  if (!made) gone(next);
  redirect(next);
}

/** The page of an invitation. It has an answer for one that cannot be used, too. */
const invitePage = (token: string) => `/onboarding?invite=${encodeURIComponent(token)}`;

export async function joinTeam(formData: FormData): Promise<void> {
  const token = field(formData, "token");
  const u = await signedIn(invitePage(token));
  const joined = await acceptInvite(u.id, token, field(formData, "myName")).catch((e) => {
    // the page of the invitation tells whether they belong to the team by now, and says that nobody knew
    if (e instanceof CommitUnknown) redirect(`${invitePage(token)}&unsure=1`);
    throw e;
  });
  if (!joined) {
    if (!(await currentUser())) gone(invitePage(token));
    redirect(invitePage(token));
  }
  await enterSpace(u.id, joined);
  redirect("/home");
}

/** Signs out, and comes back to the invitation with whichever account is signed in next. */
export async function changeAccount(formData: FormData): Promise<void> {
  await signOut({ redirectTo: loginUrl(invitePage(field(formData, "token"))) });
}

/**
 * Signs out someone who has another account, and takes the one they are in away if Google or Microsoft made it and nothing was done with it.
 * Whose it is says their sign-in, never the form.
 */
export async function haveAccount(formData: FormData): Promise<void> {
  const token = field(formData, "token"), next = token ? invitePage(token) : safeNext(formData.get("next"));
  const u = await currentUser(), by = u && await removeUnused(u.id, u.sessionVersion ?? 0);
  await signOut({ redirect: false });
  // the account page is where they add it, unless they were on their way to something
  redirect(loginUrl(by && next === safeNext(null) ? ACCOUNT_PAGE : next, by ? { own: "removed", by } : { own: "left" }));
}
