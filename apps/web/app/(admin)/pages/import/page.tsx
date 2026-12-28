import Link from "next/link";
import { requireMembership } from "@/lib/tenant";
import { InSpace } from "@/components/shell/in-space";
import { getI18n } from "@/lib/i18n/server";
import { ImportPageForm } from "./import-page-form";

export async function generateMetadata() { return { title: (await getI18n()).t("粘贴做好的网页") }; }
export const dynamic = "force-dynamic";

/** Saves a page someone's own AI wrote as it is; the studio then shows and publishes it like any other free page. */
export default async function ImportPage() {
  const m = await requireMembership();
  const { t } = await getI18n();
  return (
    <InSpace space={m.org.id}>
      <div className="max-w-3xl">
        <Link href="/home" className="text-[14px] underline-offset-4 hover:underline">{t("← 首页")}</Link>
        <h1 className="mt-4 text-[24px] font-normal">{t("粘贴做好的网页")}</h1>
        <p className="mb-6 mt-2 text-sm text-muted">{t("把 ChatGPT、Claude 或其他 AI 写好的网页放进来，Allpage 原样保存，不会改写，也不收费。发布前只有你能看到。")}</p>
        <ImportPageForm space={m.org.id} />
      </div>
    </InSpace>
  );
}
