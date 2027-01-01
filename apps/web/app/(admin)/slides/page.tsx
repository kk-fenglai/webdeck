import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function Slides({ searchParams }: { searchParams: Promise<{ department?: string; period?: string }> }) {
  const sp = await searchParams;
  const q = new URLSearchParams({ view: "mine", type: "slides" });
  if (sp.department) q.set("department", sp.department);
  if (sp.period?.trim()) q.set("period", sp.period.trim());
  redirect(`/home?${q}`);
}
