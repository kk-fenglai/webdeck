import { headers } from "next/headers";
import Link from "next/link";
import { getI18n } from "@/lib/i18n/server";
import { loginUrl, PATH_HEADER } from "@/lib/next-path";
import { currentUser } from "@/lib/tenant";

/**
 * Themed 404 of the signed-in pages and the studios: a project that does not exist or that the user may not open. It is not
 * told which, so it cannot say. Someone signed out may be the owner, and can sign in and come back to the same address.
 */
export async function NotFoundView() {
  const { t } = await getI18n();
  const signIn = (await currentUser()) ? null : loginUrl((await headers()).get(PATH_HEADER));
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-5 py-24 text-center">
      <h1 className="text-2xl font-normal">{t("找不到这个页面")}</h1>
      <p className="text-sm text-muted">{t("它可能已被删除，或者你没有权限打开。")}</p>
      {signIn && <Link href={signIn} className="btn-primary h-10">{t("登录")}</Link>}
      <Link href="/home" className="btn-ghost h-10">{t("回到工程")}</Link>
    </div>
  );
}
