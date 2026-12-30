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

/** Part of a form that sets a password: that Google and Microsoft still lead into the account, and a box to take them off with it. `goes`: they go anyway. */
export function UnbindProviders({ who, goes = false, t }: { who: string; goes?: boolean; t: T }) {
  if (!who) return null;
  if (goes) return <p className="note-warn">{t("保存后，{who} 登录会解绑，因为这个邮箱还没有确认过。设好密码后，可以到「个人账号」重新绑定。", { who })}</p>;
  return (
    <div className="space-y-3 text-[13px] leading-[1.5]">
      <p className="text-text">{t("这个账号还绑定了 {who}。改密码后，用它仍然可以登录。", { who })}</p>
      <label className="flex items-start gap-2 text-[14px] text-text"><input type="checkbox" name="unbind" className="mt-1" /> {t("同时解绑 {who}", { who })}</label>
      <p className="text-muted">{t("不是你自己绑定的，请勾选。")}</p>
    </div>
  );
}
