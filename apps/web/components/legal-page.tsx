import { LangSwitch } from "@/components/i18n";
import { LegalArticle } from "@/components/legal-article";
import { SiteLink as Link } from "@/components/site-link";
import { getI18n } from "@/lib/i18n/server";
import { loadLegalDocument, type LegalDocKind } from "@/lib/legal";

export async function LegalPage({ kind }: { kind: LegalDocKind }) {
  const { t, lang } = await getI18n();
  const doc = loadLegalDocument(kind, lang);
  const other = kind === "privacy" ? { href: "/terms", label: t("使用条款") } : { href: "/privacy", label: t("隐私政策") };

  return (
    <main className="min-h-screen bg-background px-6 pb-20">
      <div className="mx-auto max-w-[680px]">
        <header className="flex items-center justify-between gap-4 py-6">
          <Link href="/" className="text-[17px] font-semibold" aria-label={t("Allpage 首页")}>Allpage</Link>
          <div className="flex items-center gap-3">
            <LangSwitch />
            <Link href="/login" className="link text-sm max-sm:hidden">{t("登录")}</Link>
          </div>
        </header>

        <LegalArticle doc={doc} />

        <footer className="mt-16 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-line pt-8 text-sm text-muted">
          <Link href={other.href} className="link">{other.label}</Link>
          <Link href="/" className="link">{t("Allpage 首页")}</Link>
        </footer>
      </div>
    </main>
  );
}
