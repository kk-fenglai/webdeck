import type { Metadata } from "next";
import { Be_Vietnam_Pro, DM_Mono, Newsreader } from "next/font/google";
import "./globals.css";

const sans = Be_Vietnam_Pro({ variable: "--font-sans", subsets: ["latin"], weight: ["400", "500"] });
const mono = DM_Mono({ variable: "--font-mono", subsets: ["latin"], weight: ["400", "500"] });
const serif = Newsreader({ variable: "--font-serif", subsets: ["latin"], weight: "variable", axes: ["opsz"] });

export const metadata: Metadata = {
  title: { default: "WebDeck", template: "%s · WebDeck" },
  description: "外贸方案：一句话生成、一个链接发出、每一页都知道客户看了多久。",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" className={`${sans.variable} ${mono.variable} ${serif.variable} h-full`}>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
