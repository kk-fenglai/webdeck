"use server";
import { notFound, redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { billing } from "@/lib/charging";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { MICROS_PER_DOLLAR } from "@/lib/ledger";
import { getI18n } from "@/lib/i18n/server";
import { requireMembership } from "@/lib/tenant";
import { paymentPage, topups } from "@/lib/topup";

/** The month's spending above which the signed-in person wants a mail; empty for none. */
export async function setMonthlyAlert(formData: FormData) {
  if (!billing() && !topups()) notFound();
  const m = await requireMembership();
  const typed = String(formData.get("dollars") ?? "").trim();
  const cents = Math.round(Number(typed) * 100);
  if (typed && !(cents >= 1 && cents <= 10_000_000)) redirect("/settings/balance?alert=invalid");
  await db.update(users).set({ monthlyAlertMicros: typed ? cents * (MICROS_PER_DOLLAR / 100) : null }).where(eq(users.id, m.user.id));
  redirect("/settings/balance?alert=saved");
}

/** Takes the signed-in person to Stripe's page, to add money to their own balance. */
export async function addMoney(formData: FormData) {
  const m = await requireMembership();
  redirect(await paymentPage({ id: m.user.id, email: m.user.email }, Number(formData.get("dollars")), (await getI18n()).lang) ?? "/settings/balance?paid=closed");
}
