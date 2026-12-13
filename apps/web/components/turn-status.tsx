"use client";
import { useEffect, useState } from "react";
import { useT } from "@/components/i18n";

/** What the AI is doing right now, already translated: a short title and an optional line under it. */
export type TurnStep = { title: string; detail?: string };

/** A step that has not changed for this long gets a line saying it is still going. */
const SLOW_MS = 15_000;

/** The AI's current step in the chat: a spinner, the step, and how long the turn has run. Mounts when a turn starts. */
export function TurnStatus({ step }: { step: TurnStep }) {
  const t = useT();
  const [now, setNow] = useState(() => Date.now());
  const [started] = useState(now);
  const key = `${step.title}\n${step.detail ?? ""}`;
  const [since, setSince] = useState({ key, at: now });
  if (since.key !== key) setSince({ key, at: now });

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const detail = now - since.at > SLOW_MS ? t("这一步比平时久，还在进行，请稍等") : step.detail;
  return (
    <div className="flex items-start gap-3">
      <svg className="mt-px size-5 shrink-0 animate-spin motion-reduce:animate-[spin_3s_linear_infinite]" viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="8" fill="none" className="stroke-line" strokeWidth="2.5" />
        <path d="M10 2a8 8 0 0 1 8 8" fill="none" className="stroke-text" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
      <div key={step.title} role="status" className="turn-step min-w-0">
        <div className="font-semibold">{step.title}</div>
        {detail && <div className="truncate text-xs text-muted">{detail}</div>}
      </div>
      <div className="ml-auto shrink-0 text-xs tabular-nums text-muted">{t("{n} 秒", { n: Math.floor((now - started) / 1000) })}</div>
    </div>
  );
}
