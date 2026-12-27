import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LangSwitch } from "@/components/i18n";
import { JsonLd } from "@/components/json-ld";
import { SiteLink as Link } from "@/components/site-link";
import { GUIDES, guideText } from "@/lib/guides";
import { getI18n, getLang } from "@/lib/i18n/server";
import { guideJsonLd, guidePage, publicMetadata } from "@/lib/public-site";

type Props = { params: Promise<{ slug: string }> };

const find = async (params: Props["params"]) => {
  const { slug } = await params;
  return GUIDES.find((g) => g.slug === slug) ?? notFound();
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return publicMetadata(guidePage(await find(params)), await getLang());
}

/** One guide or example, readable by anyone. */
export default async function GuidePage({ params }: Props) {
  const guide = await find(params);
  const { t, lang } = await getI18n();
  const tips = guide.tips.map((tip) => guideText(tip, lang));
  return (
    <main className="min-h-screen bg-background px-6 pb-20">
      <JsonLd data={guideJsonLd(guide, lang)} />
      <div className="mx-auto max-w-[680px]">
        <header className="flex items-center justify-between gap-4 py-6">
          <Link href="/" className="text-[17px] font-semibold" aria-label={t("Allpage 首页")}>Allpage</Link>
          <div className="flex items-center gap-3">
            <LangSwitch />
            <Link href="/login" className="link text-sm max-sm:hidden">{t("登录")}</Link>
          </div>
        </header>

        <article className="pt-8 sm:pt-12">
          <p className="label">{guide.tag[lang]}</p>
          <h1 className="mt-2 text-[28px] font-semibold leading-[1.3] sm:text-[34px]">{guide.title[lang]}</h1>
          <p className="mt-5 text-[17px] leading-[1.7] text-muted">{guideText(guide.intro, lang)}</p>
          <ol className="mt-10 space-y-8">
            {guide.steps.map((step, i) => (
              <li key={i} className="grid grid-cols-[32px_1fr] gap-x-4">
                <span aria-hidden="true" className="flex size-8 items-center justify-center rounded-full bg-surface text-sm font-semibold tabular-nums">{i + 1}</span>
                <div className="min-w-0">
                  <h2 className="text-[19px] font-semibold leading-8">{step.title[lang]}</h2>
                  <p className="mt-2 text-[16px] leading-[1.75]">{guideText(step.body, lang)}</p>
                </div>
              </li>
            ))}
          </ol>
          <section className="mt-10 rounded-2xl bg-surface px-6 py-5">
            <h2 className="text-[16px] font-semibold">{t("还要知道")}</h2>
            <ul className="mt-3 list-disc space-y-2 pl-5 text-[15px] leading-[1.7]">
              {tips.map((tip) => <li key={tip}>{tip}</li>)}
            </ul>
          </section>
          <Link href="/login?mode=register" className="btn-primary mt-10 h-[52px] px-7 text-[17px]">{t("免费开始")}</Link>
        </article>

        <nav className="mt-16 border-t border-line pt-8" aria-label={t("其他指南和示例")}>
          <h2 className="text-[16px] font-semibold">{t("其他指南和示例")}</h2>
          <ul className="mt-4 space-y-3 text-[16px]">
            {GUIDES.filter((g) => g.slug !== guide.slug).map((g) => (
              <li key={g.slug}><Link href={`/guides/${g.slug}`} className="link">{g.title[lang]}</Link></li>
            ))}
          </ul>
        </nav>
      </div>
    </main>
  );
}
