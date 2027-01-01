"use server";
import { redirect } from "next/navigation";
import { findClient } from "@/lib/connect/clients";
import { connect } from "@/lib/connect/connections";
import { filesPath } from "@/lib/connect/files";
import { answerTo, connectPath, readAsked, refusedBecause } from "@/lib/connect/request";
import { signOut } from "@/lib/auth";
import { pointsNowhere } from "@/lib/errors";
import { loginUrl } from "@/lib/next-path";
import { countConnect } from "@/lib/password-tries";
import { currentUser, memberOfSpace } from "@/lib/tenant";

const askedIn = (formData: FormData) => readAsked(Object.fromEntries(formData)) ?? {};

/** The person said yes. Nothing the form carries is taken on trust: whatever does not hold goes back to the page, which says what is wrong. */
export async function allow(formData: FormData): Promise<void> {
  const asked = askedIn(formData), here = connectPath(asked);
  const user = await currentUser();
  if (!user) redirect(loginUrl(here));
  const m = await memberOfSpace(formData.get("space"));
  if (!m || refusedBecause(asked)) redirect(here);
  const wait = await countConnect("allow", user.id);
  if (wait) redirect(`${here}&wait=${wait}`);
  const client = await findClient(asked.client_id ?? "", asked.redirect_uri ?? "");
  if (typeof client === "string") redirect(here);
  const code = await connect(m, user.sessionVersion, client, asked).catch((e) => {
    if (pointsNowhere(e, "connections_member_id_members_id_fk")) return null; // taken out of the company this moment
    throw e;
  });
  redirect(code ? answerTo(client, asked, { code }) : here);
}

/** Signs out, and comes back with whichever account is signed in next. */
export async function switchAccount(formData: FormData): Promise<void> {
  await signOut({ redirectTo: loginUrl(connectPath(askedIn(formData))) });
}

/** The same from the page that takes files. */
export async function switchAccountForFiles(formData: FormData): Promise<void> {
  await signOut({ redirectTo: loginUrl(filesPath(String(formData.get("u")))) });
}
