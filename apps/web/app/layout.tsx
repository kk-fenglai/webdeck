import type { Metadata } from "next";
import { Inter, Space_Grotesk } from "next/font/google";
import { headers } from "next/headers";
import { getLang, getTimeZone } from "@/lib/i18n/server";
import { timeZoneScript } from "@/lib/i18n/time-zone";
import { PATH_HEADER } from "@/lib/next-path";
import { I18nProvider } from "@/components/i18n";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"], weight: ["300", "400", "500", "600", "700"] });
const display = Space_Grotesk({ variable: "--font-space-grotesk", subsets: ["latin"], weight: ["400", "500", "700"] });

export async function generateMetadata(): Promise<Metadata> {
  const en = (await getLang()) === "en";
  return {
    title: { default: "WebDeck", template: "%s · WebDeck" },
    description: en ? "Export proposals: written from one sentence, sent as one link, every page timed." : "外贸方案：一句话生成、一个链接发出、每一页都知道客户看了多久。",
  };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [lang, timeZone, sent] = await Promise.all([getLang(), getTimeZone(), headers()]);
  const signedInPage = sent.has(PATH_HEADER); // proxy.ts names these, and only they have times
  return (
    <html lang={lang === "en" ? "en" : "zh-CN"} className={`${inter.variable} ${display.variable} h-full`}>
      <head><script>{timeZoneScript(signedInPage ? timeZone : null)}</script></head>
      <body className="flex min-h-full flex-col bg-background font-sans text-text accent-text" suppressHydrationWarning>
        <I18nProvider lang={lang} timeZone={timeZone}>{children}</I18nProvider>
      </body>
    </html>
  );
}
