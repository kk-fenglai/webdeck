import type { Metadata } from "next";
import { LegalPage } from "@/components/legal-page";
import { getLang } from "@/lib/i18n/server";
import { PRIVACY, publicMetadata } from "@/lib/public-site";

export async function generateMetadata(): Promise<Metadata> {
  return publicMetadata(PRIVACY, await getLang());
}

export default function PrivacyPage() {
  return <LegalPage kind="privacy" />;
}
