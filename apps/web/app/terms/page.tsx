import type { Metadata } from "next";
import { LegalPage } from "@/components/legal-page";
import { getLang } from "@/lib/i18n/server";
import { publicMetadata, TERMS } from "@/lib/public-site";

export async function generateMetadata(): Promise<Metadata> {
  return publicMetadata(TERMS, await getLang());
}

export default function TermsPage() {
  return <LegalPage kind="terms" />;
}
