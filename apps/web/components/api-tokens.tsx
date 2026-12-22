"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useLang, useT } from "@/components/i18n";
import { CopyButton } from "@/components/client";
import { SettingsRow, SettingsSection, smallBtn } from "@/components/settings-list";
import { createApiToken, revokeApiToken } from "@/app/(admin)/settings/token-actions";
import { msg, sentence, type Message } from "@/lib/i18n/errors";

export type TokenRow = { id: string; name: string; prefix: string; createdAt: string; lastUsedAt: string | null };

/**
 * A member's access tokens for the Claude connector. A new token is shown once, with the command that connects
 * Claude Code to this WebDeck; after that only its first characters are known.
 */
export function ApiTokens({ space, tokens, endpoint }: { space: string; tokens: TokenRow[]; endpoint: string }) {
  const t = useT();
  const { lang } = useLang();
  const router = useRouter();
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  const [error, setError] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
    setError(null);
    const r = await createApiToken(space, name).catch(() => ({ ok: false as const, error: msg("project.create") }));
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    setFresh(r.token);
    setName("");
    router.refresh();
  };
  const revoke = async (id: string) => {
    if (!window.confirm(t("撤销后，用这个令牌接入的 Claude 立刻不能再访问。确定撤销？"))) return;
    await revokeApiToken(id);
    router.refresh();
  };
  const command = fresh ? `claude mcp add --transport http webdeck ${endpoint} --header "Authorization: Bearer ${fresh}"` : "";

  return (
    <SettingsSection title={t("访问令牌")} description={t("让 Claude 以你的身份新建、修改和发布你的网页。令牌等同于你本人，不要交给别人，也不要放进代码仓库。")}>
      {fresh && (
        <div className="my-3 space-y-3 rounded-2xl bg-surface px-4 py-3 text-[14px]">
          <p className="font-semibold">{t("令牌只显示这一次，请现在复制。")}</p>
          <div className="flex flex-wrap items-center gap-2"><code className="min-w-0 break-all">{fresh}</code><CopyButton text={fresh} label={t("复制令牌")} className={smallBtn} /></div>
          <p className="text-muted">{t("在 Claude Code 里接入，执行这条命令：")}</p>
          <div className="flex flex-wrap items-center gap-2"><code className="min-w-0 break-all">{command}</code><CopyButton text={command} label={t("复制命令")} className={smallBtn} /></div>
        </div>
      )}
      {tokens.map((k) => (
        <SettingsRow key={k.id} label={<>{k.name} <code className="text-muted">{k.prefix}…</code></>}
          sub={<>{t("创建于 {date}", { date: k.createdAt })} · {k.lastUsedAt ? t("最后使用 {date}", { date: k.lastUsedAt }) : t("还没有用过")}</>}>
          <button type="button" className={smallBtn} onClick={() => void revoke(k.id)}>{t("撤销")}</button>
        </SettingsRow>
      ))}
      <form onSubmit={create} className="flex flex-wrap items-center gap-x-6 gap-y-2 py-3">
        <label className="min-w-0 flex-1 text-sm text-text" htmlFor="token-name">{t("生成令牌")}</label>
        <div className="flex items-center gap-2">
          <input id="token-name" value={name} maxLength={60} disabled={busy} onChange={(e) => setName(e.target.value)} placeholder={t("例如：我的笔记本")} aria-label={t("令牌名称")} className="input h-8 w-[200px]" />
          <button type="submit" className={smallBtn} disabled={busy || !name.trim()}>{t("生成")}</button>
        </div>
      </form>
      {error && <p className="note-warn my-3">{sentence(lang, error)}</p>}
    </SettingsSection>
  );
}
