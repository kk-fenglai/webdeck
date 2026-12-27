import type { Metadata } from "next";
import { JsonLd } from "@/components/json-ld";
import { Landing } from "@/components/landing/landing";
import { guideCards } from "@/lib/guides";
import { getLang } from "@/lib/i18n/server";
import { currentUser } from "@/lib/tenant";
import { HOME, homeJsonLd, publicMetadata } from "@/lib/public-site";

export const generateMetadata = async (): Promise<Metadata> => publicMetadata(HOME, await getLang());

export default async function Home() {
  const lang = await getLang();
  return <><JsonLd data={homeJsonLd(lang)} /><Landing guides={guideCards(lang)} signedIn={!!(await currentUser())} /></>;
}
