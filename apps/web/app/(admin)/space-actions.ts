"use server";
import { redirect } from "next/navigation";
import { requireSpace } from "@/lib/tenant";

/** Shows another of the user's spaces, from its start page. */
export async function switchSpace(space: string): Promise<void> {
  await requireSpace(space);
  redirect("/home");
}
