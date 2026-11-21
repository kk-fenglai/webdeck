import { requireMembership } from "@/lib/tenant";

/** The studios fill the viewport themselves; they skip the admin sidebar and top bar. */
export default async function StudioLayout({ children }: { children: React.ReactNode }) {
  await requireMembership();
  return children;
}
