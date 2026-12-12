"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useLang, useT } from "@/components/i18n";
import { translateMsg } from "@/lib/i18n/core";
import { CopyButton } from "@/components/client";
import { createApiToken, revokeApiToken } from "@/app/(admin)/settings/token-actions";

export type TokenRow = { id: string; name: string; prefix: string; createdAt: string; lastUsedAt: string | null };

/**
 * A member's access tokens for the Claude connector. A new token is shown once, with the command that connects
 * Claude Code to this WebDeck; after that only its first characters are known.
 */
export function ApiTokens({ tokens, endpoint }: { tokens: TokenRow[]; endpoint: string }) {
  const t = useT();
  const { lang } = useLang();
  const router = useRouter();
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
    setError(null);
    const r = await createApiToken(name).catch(() => ({ ok: false as const, error: "创建失败，请重试" }));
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
    <section className="card space-y-5">
      <div>
        <div className="label">{t("访问令牌")}</div>
        <p className="mt-1 text-[14px] text-muted">{t("让 Claude 以你的身份新建、修改和发布你的网页。令牌等同于你本人，不要交给别人，也不要放进代码仓库。")}</p>
      </div>
      {fresh && (
        <div className="space-y-3 rounded-[4px] bg-surface px-4 py-3 text-[14px]">
          <p className="font-semibold">{t("令牌只显示这一次，请现在复制。")}</p>
          <div className="flex flex-wrap items-center gap-2"><code className="min-w-0 break-all">{fresh}</code><CopyButton text={fresh} label={t("复制令牌")} /></div>
          <p className="text-muted">{t("在 Claude Code 里接入，执行这条命令：")}</p>
          <div className="flex flex-wrap items-center gap-2"><code className="min-w-0 break-all">{command}</code><CopyButton text={command} label={t("复制命令")} /></div>
        </div>
      )}
      <ul className="space-y-2">
        {tokens.map((k) => (
          <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] bg-surface px-4 py-3 text-[14px]">
            <div className="min-w-0">
              <span className="font-semibold">{k.name}</span> <code className="text-muted">{k.prefix}…</code>
              <div className="text-xs text-muted">{t("创建于 {date}", { date: k.createdAt })} · {k.lastUsedAt ? t("最后使用 {date}", { date: k.lastUsedAt }) : t("还没有用过")}</div>
            </div>
            <button type="button" className="btn-ghost h-8" onClick={() => void revoke(k.id)}>{t("撤销")}</button>
          </li>
        ))}
      </ul>
      <form onSubmit={create} className="flex flex-wrap items-end gap-2">
        <label className="block min-w-0 flex-1 text-sm font-semibold">
          {t("令牌名称")}
          <input value={name} maxLength={60} disabled={busy} onChange={(e) => setName(e.target.value)} placeholder={t("例如：我的笔记本")} className="input mt-1 block" />
        </label>
        <button type="submit" className="btn-primary" disabled={busy || !name.trim()}>{t("生成令牌")}</button>
      </form>
      {error && <p className="note-warn">{translateMsg(lang, error)}</p>}
    </section>
  );
}
