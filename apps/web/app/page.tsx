import type { Metadata } from "next";
import { Landing } from "@/components/landing/landing";
import { guideCards } from "@/lib/guides";
import { getLang } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const en = (await getLang()) === "en";
  return {
    title: { absolute: en ? "WebDeck — export proposals sent as one link" : "WebDeck — 一个链接发出的外贸方案" },
    description: en ? "Export proposals: written from one sentence, sent as one link, every page timed." : "外贸方案：一句话生成、一个链接发出、每一页都知道客户看了多久。",
  };
}

export default async function Home() {
  return <Landing guides={guideCards(await getLang())} />;
}
