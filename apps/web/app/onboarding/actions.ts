"use server";
import { redirect } from "next/navigation";
import { getLang } from "@/lib/i18n/server";
import { loginUrl } from "@/lib/next-path";
import { currentUser, enterSpace } from "@/lib/tenant";
import { acceptInvite, createWorkspace } from "@/lib/workspace";

/** Why the company form came back, with what was typed in it. */
export type CompanyState = { error: string; name: string; companyName: string; myName: string } | null;

const field = (formData: FormData, name: string) => String(formData.get(name) ?? "").trim();

async function signedIn(next: string) {
  const u = await currentUser();
  if (!u) redirect(loginUrl(next));
  return u;
}

export async function createCompany(_: CompanyState, formData: FormData): Promise<CompanyState> {
  const u = await signedIn("/onboarding");
  const typed = { name: field(formData, "name"), companyName: field(formData, "companyName"), myName: field(formData, "myName") };
  if (!typed.name) return { error: "请填写公司名称。", ...typed };
  await createWorkspace(u.id, typed.myName, { kind: "company", name: typed.name, publicName: typed.companyName });
  redirect("/home");
}

/** Into the product without a company: a space of the person's own. */
export async function skipCompany(formData: FormData): Promise<void> {
  const u = await signedIn("/onboarding");
  await createWorkspace(u.id, field(formData, "myName"), { kind: "personal", lang: await getLang() });
  redirect("/home");
}

export async function joinTeam(formData: FormData): Promise<void> {
  const token = field(formData, "token");
  const u = await signedIn(`/onboarding?invite=${encodeURIComponent(token)}`);
  const joined = await acceptInvite(u.id, token, field(formData, "myName"));
  if (!joined) redirect("/onboarding");
  await enterSpace(u.id, joined);
  redirect("/home");
}
