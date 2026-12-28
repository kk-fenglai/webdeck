"use server";
import { redirect } from "next/navigation";
import { signOut } from "@/lib/auth";
import { CommitUnknown } from "@/lib/errors";
import { sentence } from "@/lib/i18n/errors";
import { getLang } from "@/lib/i18n/server";
import { loginUrl, onboardingUrl, safeNext } from "@/lib/next-path";
import { currentUser, enterSpace } from "@/lib/tenant";
import { acceptInvite, createWorkspace } from "@/lib/workspace";

/** Why the company form came back, with what was typed in it. */
export type CompanyState = { error: string; name: string; companyName: string; myName: string } | null;

/** Leads back to `page`, which says that nobody knows whether this was saved. */
const unsureAt = (page: string) => (e: unknown): never => {
  if (e instanceof CommitUnknown) redirect(page);
  throw e;
};

const field = (formData: FormData, name: string) => String(formData.get(name) ?? "").trim();

async function signedIn(next: string) {
  const u = await currentUser();
  if (!u) redirect(loginUrl(next));
  return u;
}

export async function createCompany(_: CompanyState, formData: FormData): Promise<CompanyState> {
  const next = safeNext(formData.get("next")), u = await signedIn(onboardingUrl(next));
  const typed = { name: field(formData, "name"), companyName: field(formData, "companyName"), myName: field(formData, "myName") };
  if (!typed.name) return { error: "请填写公司名称。", ...typed };
  try {
    await createWorkspace(u.id, typed.myName, { kind: "company", name: typed.name, publicName: typed.companyName });
  } catch (e) {
    if (e instanceof CommitUnknown) return { error: sentence(await getLang(), e.said), ...typed };
    throw e;
  }
  redirect(next);
}

/** Into the product without a company: a space of the person's own. */
export async function skipCompany(formData: FormData): Promise<void> {
  const next = safeNext(formData.get("next")), u = await signedIn(onboardingUrl(next));
  await createWorkspace(u.id, field(formData, "myName"), { kind: "personal", lang: await getLang() }).catch(unsureAt(`${onboardingUrl(next)}${next === "/home" ? "?" : "&"}unsure=1`));
  redirect(next);
}

/** The page of an invitation. It has an answer for one that cannot be used, too. */
const invitePage = (token: string) => `/onboarding?invite=${encodeURIComponent(token)}`;

export async function joinTeam(formData: FormData): Promise<void> {
  const token = field(formData, "token");
  const u = await signedIn(invitePage(token));
  const joined = await acceptInvite(u.id, token, field(formData, "myName")).catch(unsureAt(`${invitePage(token)}&unsure=1`));
  if (!joined) redirect(invitePage(token));
  await enterSpace(u.id, joined);
  redirect("/home");
}

/** Signs out, and comes back to the invitation with whichever account is signed in next. */
export async function changeAccount(formData: FormData): Promise<void> {
  await signOut({ redirectTo: loginUrl(invitePage(field(formData, "token"))) });
}
