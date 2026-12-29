import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { LangSwitch } from "@/components/i18n";
import { SubmitButton } from "@/components/client";
import { findClient, type Client } from "@/lib/connect/clients";
import { answerTo, connectPath, readAsked, refusedBecause, type Asked } from "@/lib/connect/request";
import { getI18n } from "@/lib/i18n/server";
import type { T } from "@/lib/i18n/core";
import { loginUrl, onboardingUrl } from "@/lib/next-path";
import { countConnect } from "@/lib/password-tries";
import { currentMembership, currentSpaces, currentUser } from "@/lib/tenant";
import { allow, switchAccount } from "./actions";

type Params = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() { return { title: (await getI18n()).t("连接 AI 应用") }; }

const BIG = "h-[52px] w-full text-[17px]";
const TEXT = "mt-4 text-[14px] leading-[1.55] text-muted wrap-anywhere";

/** Where an AI app sends someone to be let in. Nothing goes back to the app before the app and its address are known to be right. */
export default async function Connect({ searchParams }: Params) {
  const params = await searchParams, asked = readAsked(params);
  const { t } = await getI18n();
  if (!asked) return <Page><Says title={t("这个连接请求不对")} text={t("请回到你的 AI 应用，重新连接一次。")} /></Page>;
  const here = connectPath(asked), user = await currentUser();
  if (!user) redirect(loginUrl(here));
  const now = await currentMembership();
  if (!now) redirect(onboardingUrl(here));

  const wait = Number(params.wait) || await countConnect("ask", user.id);
  if (wait) return <Page><Says title={t("连接次数太多")} text={t("请等 {n} 分钟，再回到 AI 应用重新连接。", { n: wait })} /></Page>;
  const client = await findClient(asked.client_id ?? "", asked.redirect_uri ?? "");
  if (client === "unreachable") return <Page><Says title={t("现在连不上")} text={t("我们暂时读不到这个 AI 应用的信息。请稍后再试。")} action={<a href={here} className={`btn-primary ${BIG}`}>{t("再试一次")}</a>} /></Page>;
  if (client === "unknown") return <Page><Says title={t("这个应用还不能用登录的方式连接")} text={t("目前可以这样连接的有 Claude 和 ChatGPT。别的应用请到「个人账号」生成访问令牌，用令牌连接。")} action={<Link href="/settings/account" className={`btn-primary ${BIG}`}>{t("打开个人账号")}</Link>} /></Page>;
  const refused = refusedBecause(asked);
  if (refused) redirect(answerTo(client, asked, { error: refused }));

  const spaces = (await currentSpaces()).map(({ org }) => ({ id: org.id, name: org.name }));
  return <Page><Consent t={t} client={client} asked={asked} email={user.email ?? ""} spaces={spaces} space={now.org.id} /></Page>;
}

function Page({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-6 py-12">
      <div className="w-full max-w-[400px]">
        <div className="mb-10 flex items-center justify-between gap-4"><span className="text-[17px] font-semibold">Allpage</span><LangSwitch /></div>
        {children}
      </div>
    </main>
  );
}

function Says({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return <><h1 className="text-[24px] font-normal">{title}</h1><p className={TEXT}>{text}</p>{action && <div className="mt-8">{action}</div>}</>;
}

function Consent({ t, client, asked, email, spaces, space }: { t: T; client: Client; asked: Asked; email: string; spaces: { id: string; name: string }[]; space: string }) {
  const { app, local } = client;
  const request = Object.entries(asked).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />);
  return (
    <>
      <h1 className="text-[24px] font-normal">{t("把 {app} 连接到 Allpage", { app })}</h1>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-[14px]">
        <p className="min-w-0 wrap-anywhere"><span className="text-muted">{t("登录账号")}</span><br />{email}</p>
        <form action={switchAccount}>{request}<button type="submit" className="link">{t("换账号")}</button></form>
      </div>
      <form action={allow} className="mt-5">
        {request}
        {spaces.length > 1 ? (
          <label className="block text-[14px]"><span className="text-muted">{t("连接到哪个空间")}</span>
            <select name="space" defaultValue={space} className="input mt-1 w-full">{spaces.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
          </label>
        ) : (
          <p className="text-[14px] wrap-anywhere"><span className="text-muted">{t("空间")}</span><br />{spaces[0].name}<input type="hidden" name="space" value={space} /></p>
        )}
        <div className="mt-6 rounded-2xl bg-surface px-5 py-4 text-[14px] leading-[1.55]">
          <p className="font-semibold">{t("连接后，{app} 可以：", { app })}</p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>{t("查看、新建和修改你自己建的网页")}</li>
            <li>{t("发布或删除你自己建的网页")}</li>
            <li>{t("在你同意后让 Allpage 代写，费用从余额扣")}</li>
          </ul>
        </div>
        <p className={TEXT}>{local ? t("同意后会回到这台电脑上的 {app}。以后可以在「个人账号」里断开。", { app }) : t("同意后会回到 {host}。以后可以在「个人账号」里断开。", { host: new URL(client.redirectUri).host })}</p>
        {local && <p className="note-warn mt-4">{t("只有你刚才在这台电脑上用 {app} 连接 Allpage，才点同意（{host}）。", { app, host: new URL(client.redirectUri).host })}</p>}
        <div className="mt-6 space-y-3">
          <SubmitButton className={`btn-primary ${BIG}`}>{t("同意并连接")}</SubmitButton>
          <a href={answerTo(client, asked, { error: "access_denied" })} className={`btn-ghost ${BIG}`}>{t("取消")}</a>
        </div>
      </form>
    </>
  );
}
