"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useLang, useT } from "@/components/i18n";
import { CopyButton } from "@/components/client";
import { SettingsRow, SettingsSection, smallBtn } from "@/components/settings-list";
import { createApiToken, disconnectApp, revokeApiToken } from "@/app/(admin)/settings/token-actions";
import { connectWith, signInWith } from "@/lib/connector/connect";
import type { T } from "@/lib/i18n/core";
import { sentence, type Message } from "@/lib/i18n/errors";
import { noAnswer } from "@/lib/no-answer";

/** `latest`: of several, the one used last. */
export type AppRow = { id: string; app: string; space: string; createdAt: string; lastUsedAt: string | null; latest: boolean };
export type TokenRow = { id: string; name: string; prefix: string; createdAt: string; lastUsedAt: string | null };

/** A value to take into another app, as it goes in there, with its button. */
function Copied({ text, label }: { text: string; label: string }) {
  return <div className="flex flex-wrap items-center gap-2"><code className="min-w-0 break-all">{text}</code><CopyButton text={text} label={label} className={smallBtn} /></div>;
}

/** What a new token connects with: any app that takes a header, and Claude Code with one command. */
export function NewToken({ token, endpoint }: { token: string; endpoint: string }) {
  const t = useT(), { header, claudeCode } = connectWith(endpoint, token);
  return (
    <div className="my-3 space-y-3 rounded-2xl bg-surface px-4 py-3 text-[14px]">
      <p className="font-semibold">{t("令牌只显示这一次，请现在复制。")}</p>
      <Copied text={token} label={t("复制令牌")} />
      <p className="text-muted">{t("在 AI 应用里填好接口地址，再加上这个请求头：")}</p>
      <Copied text={header} label={t("复制请求头")} />
      <p className="text-muted">{t("在 Claude Code 里接入，执行这条命令：")}</p>
      <Copied text={claudeCode} label={t("复制命令")} />
    </div>
  );
}

/** What is asked before a connection ends. Two of the same app differ in nothing but their time, so it names that. */
export const beforeDisconnect = (t: T, { app, createdAt }: AppRow) => t("断开 {date} 连接的 {app}？断开后它立刻不能再访问，做好的网页会保留。", { app, date: createdAt });

/**
 * How a member connects an AI app: with the address alone, by signing in, and below that with an access token, for apps that
 * cannot do that. A new token is shown once, ready to be copied into an app; after that only its first characters are known.
 */
export function ApiTokens({ space, apps, tokens, endpoint }: { space: string; apps: AppRow[]; tokens: TokenRow[]; endpoint: string }) {
  const t = useT(), claudeCode = signInWith(endpoint);
  const { lang } = useLang();
  const router = useRouter();
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  const [error, setError] = useState<Message | null>(null);
  const [appError, setAppError] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
    setError(null);
    const r = await createApiToken(space, name).catch((e) => ({ ok: false as const, error: noAnswer(e, "token.unknown") }));
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    setFresh(r.token);
    setName("");
    router.refresh();
  };
  const revoke = async (id: string) => {
    if (!window.confirm(t("撤销后，用这个令牌接入的应用立刻不能再访问。确定撤销？"))) return;
    setError(null);
    try { await revokeApiToken(id); } catch (e) { setError(noAnswer(e, "step.unknown")); return; }
    router.refresh();
  };

  const end = async (row: AppRow) => {
    if (!window.confirm(beforeDisconnect(t, row))) return;
    setAppError(null);
    const r = await disconnectApp(row.id).catch((e) => ({ ok: false as const, error: noAnswer(e, "step.unknown") }));
    if (!r.ok) { setAppError(r.error); return; }
    router.refresh();
  };

  return (
    <SettingsSection title={t("连接 AI 应用")} description={t("让 Claude 这样的 AI 应用以你的身份新建、修改和发布你的网页。")}>
      <SettingsRow label={t("接口地址")} sub={<>{t("在 Claude 里添加自定义连接器，填这个地址，登录后点「同意并连接」。")}<code className="mt-1 block break-all text-text">{endpoint}</code></>}>
        <CopyButton text={endpoint} label={t("复制地址")} className={smallBtn} />
      </SettingsRow>
      <SettingsRow label={t("连接 Claude Code")} sub={<>
        {t("在终端里先后执行这两条命令。第二条会打开网页，登录后点「同意并连接」。")}
        {[[claudeCode.add, t("复制第 1 条")], [claudeCode.login, t("复制第 2 条")]].map(([command, label]) => (
          <div key={command} className="mt-2 flex items-center justify-between gap-3 text-text"><code className="min-w-0">{command}</code><CopyButton text={command} label={label} className={`${smallBtn} shrink-0`} /></div>
        ))}
      </>} />
      {apps.map((a) => (
        <SettingsRow key={a.id} label={<>{a.app} <span className="text-muted">· {a.space}</span>{a.latest && <> <span className="pill">{t("最近用的是这个")}</span></>}</>}
          sub={<>{t("连接于 {date}", { date: a.createdAt })} · {a.lastUsedAt ? t("最近使用 {date}", { date: a.lastUsedAt }) : t("还没有用过")}</>}>
          <button type="button" className={smallBtn} onClick={() => void end(a)}>{t("断开")}</button>
        </SettingsRow>
      ))}
      {appError && <p role="alert" className="note-warn my-3">{sentence(lang, appError)}</p>}
      <details className="py-3">
        <summary className="cursor-pointer text-sm text-text">{t("用访问令牌连接")}{tokens.length > 0 && ` (${tokens.length})`}</summary>
        <p className="mt-1 text-[13px] leading-[1.5] text-muted">{t("给不能登录的应用用。类型选 Streamable HTTP。令牌等同于你本人，不要交给别人，也不要放进代码仓库。")}</p>
        {fresh && <NewToken token={fresh} endpoint={endpoint} />}
        {tokens.map((k) => (
          <SettingsRow key={k.id} label={<>{k.name} <code className="text-muted">{k.prefix}…</code></>}
            sub={<>{t("创建于 {date}", { date: k.createdAt })} · {k.lastUsedAt ? t("最后使用 {date}", { date: k.lastUsedAt }) : t("还没有用过")}</>}>
            <button type="button" className={smallBtn} onClick={() => void revoke(k.id)}>{t("撤销")}</button>
          </SettingsRow>
        ))}
        <form onSubmit={create} className="flex flex-wrap items-center gap-x-6 gap-y-2 py-3">
          <label className="flex-auto text-sm text-text" htmlFor="token-name">{t("生成令牌")}</label>
          <div className="flex items-center gap-2">
            <input id="token-name" value={name} maxLength={60} disabled={busy} onChange={(e) => setName(e.target.value)} placeholder={t("例如：我的笔记本")} aria-label={t("令牌名称")} className="input h-8 w-[200px]" />
            <button type="submit" className={smallBtn} disabled={busy || !name.trim()}>{t("生成")}</button>
          </div>
        </form>
        {error && <p className="note-warn my-3">{sentence(lang, error)}</p>}
      </details>
    </SettingsSection>
  );
}
