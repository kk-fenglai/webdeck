import { SubmitButton } from "@/components/client";
import { continueWith } from "@/app/(auth)/login/actions";
import type { T } from "@/lib/i18n/core";
import type { Provider } from "@/lib/oauth/providers";

/**
 * The providers' own drawings and colours, unchanged: https://developers.google.com/identity/branding-guidelines and
 * https://learn.microsoft.com/en-us/entra/identity-platform/howto-add-branding-in-apps. Google's file is a whole small button, of which the middle is shown.
 */
export function ProviderMark({ by }: { by: Provider }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <span aria-hidden className="flex size-5 shrink-0 items-center justify-center overflow-hidden"><img src={by === "google" ? "/sign-in/google.png" : "/sign-in/microsoft.svg"} alt="" className={by === "google" ? "size-10 max-w-none shrink-0" : "size-5"} /></span>;
}

const LABEL: Record<Provider, string> = { google: "使用 Google 账号登录", microsoft: "使用 Microsoft 账号登录" };

/** Sign-in options: one button for each provider, and what became of the last try with one. */
export function ProviderButtons({ providers, next, notice, t, afterEmail }: { afterEmail?: boolean; providers: Provider[]; next: string; notice: string | null; t: T }) {
  return (
    <div className={afterEmail ? "mt-3" : "mt-8"}>
      {notice && <p role="alert" className="note mb-6">{notice}</p>}
      <div className="space-y-3">
        {providers.map((by) => (
          <form key={by} action={continueWith}>
            <input type="hidden" name="next" value={next} />
            <input type="hidden" name="by" value={by} />
            {/* theme-lint:off — the colours the two companies ask for */}
            <SubmitButton className="btn h-[52px] w-full gap-2.5 border border-[#747775] bg-white text-[15px] font-medium text-[#1f1f1f] hover:bg-surface"><ProviderMark by={by} />{t(LABEL[by])}</SubmitButton>
            {/* theme-lint:on */}
          </form>
        ))}
      </div>
      {!afterEmail && <p className="mt-8 flex items-center gap-4 text-[13px] text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">{t("或用邮箱")}</p>}
    </div>
  );
}
