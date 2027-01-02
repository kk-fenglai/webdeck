import type { Metadata } from "next";
import { unstable_rethrow } from "next/navigation";
import { JsonLd } from "@/components/json-ld";
import { Landing } from "@/components/landing/landing";
import { billing } from "@/lib/charging";
import { guideCards } from "@/lib/guides";
import { logFailure } from "@/lib/errors";
import { getLang } from "@/lib/i18n/server";
import { currentUser } from "@/lib/tenant";
import { HOME, homeJsonLd, publicMetadata } from "@/lib/public-site";

export const generateMetadata = async (): Promise<Metadata> => publicMetadata(HOME, await getLang());

/** This page opens without the database too: whoever cannot be looked up sees it signed out. */
const isSignedIn = () => currentUser().then(Boolean, (e) => {
  unstable_rethrow(e);
  logFailure("home page sign-in", e);
  return false;
});

export default async function Home() {
  const lang = await getLang();
  return <><JsonLd data={homeJsonLd(lang)} /><Landing guides={guideCards(lang)} signedIn={await isSignedIn()} freeNow={!billing()} /></>;
}
