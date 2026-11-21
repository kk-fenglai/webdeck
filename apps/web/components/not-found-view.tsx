import Link from "next/link";
import { getI18n } from "@/lib/i18n/server";

/** Themed 404 for signed-in pages: a project that does not exist or that the user may not open. */
export async function NotFoundView() {
  const { t } = await getI18n();
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 py-24 text-center">
      <h1 className="text-2xl font-normal">{t("找不到这个页面")}</h1>
      <p className="text-sm text-muted">{t("它可能已被删除，或者你没有权限打开。")}</p>
      <Link href="/home" className="btn-ghost h-10">{t("回到工程")}</Link>
    </div>
  );
}
