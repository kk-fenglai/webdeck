"use client";
import { useLang, useT } from "@/components/i18n";
import { Said } from "@/components/said";
import type { Message } from "@/lib/i18n/errors";
import type { DeckKind } from "@/lib/kinds";
import { dollars, type Money } from "@/lib/receipt";

/** The middle, not the nearest edge: the keyboard of a phone may cover the lower part of the screen. */
const intoView = (el: HTMLElement | null) => el?.scrollIntoView({ block: "center" });

/**
 * Beside a box that asks Allpage's AI to write: what is left, what the writing takes from it, and why it cannot start.
 * Nothing while nothing is charged. `has`: what stands there already, which the AI would change; null before a first
 * version. `refusal`: why the last press of send was refused, and `presses`, how many were: each shows the reason anew.
 */
export function MoneyNote({ money, has, refusal = null, presses = 0 }: { money: Money | null; has: DeckKind | null; refusal?: Message | null; presses?: number }) {
  const t = useT();
  const { lang } = useLang();
  if (!money) return null;
  const { left, from, to, low } = money, short = money.short ?? refusal;
  return (
    <div className="space-y-2 px-3 text-xs leading-5 text-muted">
      <p>
        <a href="/settings/balance" target="_blank" rel="noopener" className={`link ${low ? "font-semibold text-text" : ""}`}>{t(low && left >= 0 ? "余额只剩 {amount}" : "余额 {amount}", { amount: dollars(left) })}</a>
        {" · "}{has ? t("每次让 AI 改都会扣钱。") : t("写一稿加两次 AI 修改，一共大概 {from} 到 {to}", { from: dollars(from), to: dollars(to) })}
        {has === "slides" && `${lang === "zh" ? "" : " "}${t("自己改字不花钱。")}`}
      </p>
      {!short && left < to && <p>{t("不会欠费，余额不够付时扣到 $0 为止。")}</p>}
      {short && (presses
        ? <p key={presses} ref={intoView} role="alert" className="note-warn refused"><Said message={short} /></p>
        : <p className="note-warn"><Said message={short} /></p>)}
    </div>
  );
}
