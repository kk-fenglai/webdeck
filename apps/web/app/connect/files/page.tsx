import { redirect } from "next/navigation";
import { SubmitButton } from "@/components/client";
import { FileDrop } from "@/components/file-drop";
import { BATCH_FILES, filesOf, filesPath, openBatch } from "@/lib/connect/files";
import { MAX_FILE_BYTES } from "@/lib/extract/text";
import { getI18n } from "@/lib/i18n/server";
import { loginUrl } from "@/lib/next-path";
import { currentUser } from "@/lib/tenant";
import { switchAccountForFiles } from "../actions";
import { BIG, Page, Says, TEXT } from "../frame";

export async function generateMetadata() { return { title: (await getI18n()).t("把文件交给 Allpage") }; }

/** Where an AI app sends someone to hand over files it cannot send itself. The address opens nothing without the sign-in of the person it was made for. */
export default async function Files({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { u } = await searchParams, { t } = await getI18n();
  const opened = await openBatch("page", u);
  if (opened === "expired") return <Page><Says title={t("这个链接已经过期")} text={t("回到你的 AI 应用，让它给你一个新链接。已经收到的文件还在。")} /></Page>;
  if (opened === "ended") return <Page><Says title={t("这个连接已经断开")} text={t("请先在你的 AI 应用里重新连接 Allpage，再让它给你一个新链接。")} /></Page>;
  const note = String(u), user = await currentUser();
  if (!user) redirect(loginUrl(filesPath(note)));
  const { m, app } = opened;
  if (m.user.id !== user.id) {
    return (
      <Page>
        <Says title={t("这个链接是给另一个账号的")} text={t("你现在登录的是 {email}。请换成连接 AI 应用时用的账号。如果链接是别人发给你的，不要在这里上传文件。", { email: user.email ?? "" })}
          action={<form action={switchAccountForFiles}><input type="hidden" name="u" value={note} /><SubmitButton className={`btn-primary ${BIG}`}>{t("换账号")}</SubmitButton></form>} />
      </Page>
    );
  }
  const kept = (await filesOf(m, m.batch.id)).map((f) => ({ name: f.name, key: f.key }));
  return (
    <Page>
      <h1 className="text-[24px] font-normal">{t("把文件交给 Allpage")}</h1>
      <p className="mt-6 text-[14px] wrap-anywhere"><span className="text-muted">{t("登录账号")}</span><br />{m.user.email}</p>
      <p className="mt-3 text-[14px] wrap-anywhere"><span className="text-muted">{t("放进哪个空间")}</span><br />{m.org.name}</p>
      <p className={TEXT}>{t("这些文件原样交给 Allpage，用来写你在 {app} 里同意的那一份网页。表格里看起来是内部的列（如成本、毛利）不会交给写网页的 AI，除非你要求。", { app })}</p>
      <FileDrop note={note} space={m.org.id} app={app} kept={kept} most={BATCH_FILES} mb={MAX_FILE_BYTES / 1024 / 1024} />
    </Page>
  );
}
