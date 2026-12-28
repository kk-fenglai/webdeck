"use client";
import { useT } from "@/components/i18n";
import { Said } from "@/components/said";
import { dollars, type Money } from "@/lib/receipt";

/** Beside a box that asks Allpage's AI to write: what is left, about what one costs, and why it cannot start. Nothing while nothing is charged. */
export function MoneyNote({ money }: { money: Money | null }) {
  const t = useT();
  if (!money) return null;
  const { left, from, to, low, short } = money;
  return (
    <div className="space-y-2 px-3 text-xs leading-5 text-muted">
      <p>
        <a href="/settings/balance" target="_blank" rel="noopener" className={`link ${low ? "font-semibold text-text" : ""}`}>{t(low ? "余额只剩 {amount}" : "余额 {amount}", { amount: dollars(left) })}</a>
        {" · "}{t("做一份大概 {from} 到 {to}，含改两次", { from: dollars(from), to: dollars(to) })}
      </p>
      {short && <p className="note-warn"><Said message={short} /></p>}
    </div>
  );
}
