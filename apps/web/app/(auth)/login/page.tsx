import { redirect } from "next/navigation";
import { signIn } from "@/lib/auth";
import { currentUser } from "@/lib/tenant";
import { Field } from "@/components/ui";

export const metadata = { title: "登录" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ sent?: string; error?: string; next?: string }> }) {
  const sp = await searchParams;
  if (await currentUser()) redirect(sp.next || "/");

  async function login(formData: FormData) {
    "use server";
    const email = String(formData.get("email") ?? "").trim().toLowerCase();
    const next = String(formData.get("next") ?? "/");
    if (!email) return;
    await signIn("resend", { email, redirectTo: next, redirect: false });
    redirect("/login?sent=1");
  }

  return (
    <main className="fx-brand flex min-h-screen items-center justify-center p-4 text-white">
      <div className="glass w-full max-w-[420px] p-8">
        <div className="label !text-white/60">WebDeck</div>
        <h1 className="mt-2 font-serif text-[32px] leading-tight tracking-[-0.02em]">{sp.sent ? "邮件已发出" : "登录"}</h1>
        {sp.sent ? (
          <p className="mt-3 text-[14px] text-white/75">打开邮箱里的「登录 WebDeck」邮件，点击按钮即可进入。链接 24 小时内有效。{!process.env.RESEND_API_KEY && <span className="mt-2 block text-white/50">（开发模式：未配置 RESEND_API_KEY，登录链接已打印在服务器控制台）</span>}</p>
        ) : (
          <form action={login} className="mt-6 space-y-5">
            <input type="hidden" name="next" value={sp.next ?? "/"} />
            <Field label="工作邮箱">
              <input name="email" type="email" required autoFocus placeholder="you@company.com" className="input !border-white/40 !text-white placeholder:!text-white/35 focus:!border-white" />
            </Field>
            {sp.error && <p className="text-[13px] text-amber-200">登录链接无效或已过期，请重新发送。</p>}
            <button className="btn bg-white text-black hover:bg-white/90" type="submit">发送登录链接</button>
            <p className="text-[12px] text-white/50">无需密码。第一次登录会自动创建账号。</p>
          </form>
        )}
      </div>
    </main>
  );
}
