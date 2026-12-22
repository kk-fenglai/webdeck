"use client";
import { useEffect, useState } from "react";
import { useT } from "@/components/i18n";
import type { T } from "@/lib/i18n/core";

/** What the AI is doing right now, already translated: a short title and an optional line under it. */
export type TurnStep = { title: string; detail?: string };

/** A turn in flight. Its times are on this browser's clock and kept by the studio, so every place that shows the turn agrees. */
export type TurnProgress = TurnStep & {
  /** null when the start is not known: no time is shown. */
  startedAt: number | null;
  /** From here on a line says it is taking longer than usual. */
  slowAt: number;
};

/** Why the AI writes nothing for now. `kept` is what happens to what it wrote before it went silent. */
export function pauseStep(pause: "queued" | "asked-again", kept: string, t: T): TurnStep {
  return pause === "queued"
    ? { title: t("正在排队"), detail: t("网站同时在处理别的 AI 请求，轮到就开始") }
    : { title: t("正在重新请求 AI"), detail: kept };
}

/** A step of this studio's own turn is slow when nothing new has arrived for this long. */
export const SLOW_STEP_MS = 15_000;
/** A turn followed from outside shows no steps, only its whole length; a first draft of eight pages takes about 90 s. */
export const SLOW_TURN_MS = 120_000;

/** The AI's current step: a spinner, the step, and how long the turn has run. */
export function TurnStatus({ turn }: { turn: TurnProgress }) {
  const t = useT();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const detail = now > turn.slowAt ? t("这一步比平时久，还在进行，请稍等") : turn.detail;
  return (
    <div className="flex items-start gap-3">
      <svg className="mt-px size-5 shrink-0 animate-spin motion-reduce:animate-[spin_3s_linear_infinite]" viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="8" fill="none" className="stroke-line" strokeWidth="2.5" />
        <path d="M10 2a8 8 0 0 1 8 8" fill="none" className="stroke-text" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
      <div key={turn.title} role="status" className="turn-step min-w-0">
        <div className="font-semibold">{turn.title}</div>
        {detail && <div className="line-clamp-2 text-xs text-muted">{detail}</div>}
      </div>
      {/* the server and the browser may render it on either side of a second */}
      {turn.startedAt !== null && <div suppressHydrationWarning className="ml-auto shrink-0 text-xs tabular-nums text-muted">{t("{n} 秒", { n: Math.max(0, Math.floor((now - turn.startedAt) / 1000)) })}</div>}
    </div>
  );
}
