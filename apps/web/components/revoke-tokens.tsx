import type { T } from "@/lib/i18n/core";

export type LiveToken = { id: string; name: string; space: string; used: string };
export const tokenList = (tokens: { id: string; name: string; space: string; lastUsedAt: Date | null }[], t: T, fmtDate: (d: Date) => string): LiveToken[] =>
  tokens.map(({ id, name, space, lastUsedAt }) => ({ id, name, space, used: lastUsedAt ? t("最后使用 {date}", { date: fmtDate(lastUsedAt) }) : t("还没有用过") }));

/** Part of a form that sets a password: the access tokens that still work, in every space, and a box to revoke them with it. */
export function RevokeTokens({ tokens, t }: { tokens: LiveToken[]; t: T }) {
  if (!tokens.length) return null;
  return (
    <div className="space-y-3 text-[13px] leading-[1.5]">
      <p className="text-text">{t("还有效的访问令牌")}</p>
      <ul className="max-h-40 space-y-2 overflow-y-auto wrap-anywhere">
        {tokens.map((k) => <li key={k.id}><span className="text-text">{k.name} · {k.space}</span><span className="block text-muted">{k.used}</span></li>)}
      </ul>
      <label className="flex items-start gap-2 text-[14px] text-text"><input type="checkbox" name="revoke" className="mt-1" /> {t("同时撤销上面全部访问令牌")}</label>
      <p className="text-muted">{t("用它们接入的 AI 应用（例如 Claude、千问）会立刻断开，要用新令牌重新接入。看到不认识的，建议勾选。")}</p>
    </div>
  );
}
