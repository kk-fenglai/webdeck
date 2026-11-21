import type { Metadata } from "next";
import { Cal_Sans, Gloock, IBM_Plex_Mono, Inter, Schibsted_Grotesk } from "next/font/google";
import { getLang } from "@/lib/i18n/server";
import { I18nProvider } from "@/components/i18n";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"], weight: ["400", "500", "600", "700"] });
const sans = Schibsted_Grotesk({ variable: "--font-schibsted", subsets: ["latin"], weight: ["400", "500", "600"] });
const serif = Gloock({ variable: "--font-gloock", subsets: ["latin"], weight: "400" });
const mono = IBM_Plex_Mono({ variable: "--font-plex-mono", subsets: ["latin"], weight: ["400", "500"] });
const display = Cal_Sans({ variable: "--font-cal", subsets: ["latin"], weight: "400", adjustFontFallback: false });

export async function generateMetadata(): Promise<Metadata> {
  const en = (await getLang()) === "en";
  return {
    title: { default: "WebDeck", template: "%s · WebDeck" },
    description: en ? "Export proposals: written from one sentence, sent as one link, every page timed." : "外贸方案：一句话生成、一个链接发出、每一页都知道客户看了多久。",
  };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const lang = await getLang();
  return (
    <html lang={lang === "en" ? "en" : "zh-CN"} className={`${inter.variable} ${sans.variable} ${serif.variable} ${mono.variable} ${display.variable} h-full`}>
      <body className="flex min-h-full flex-col bg-background font-sans text-text accent-text" suppressHydrationWarning>
        <I18nProvider lang={lang}>{children}</I18nProvider>
      </body>
    </html>
  );
}
