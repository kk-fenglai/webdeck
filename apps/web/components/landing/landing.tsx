"use client";
import Link from "next/link";
import { useState, type CSSProperties, type ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { BellRing, Languages, LibraryBig, QrCode, Sparkles } from "lucide-react";
import { LangSwitch, useLang, useT } from "@/components/i18n";
import { LogoMark, Wordmark } from "@/components/brand";

const SIGNUP = "/login?mode=register";
const LOGIN = "/login";
const IMG = {
  hero: "https://images.unsplash.com/photo-1568847811512-803314424fdc?w=1600&q=80&auto=format&fit=crop",
  desk: "https://images.unsplash.com/photo-1499750310107-5fef28a66643?w=1600&q=80&auto=format&fit=crop",
  arch: "https://images.unsplash.com/photo-1731514709874-30eead90613b?w=1200&q=80&auto=format&fit=crop",
};

export function Landing() {
  return (
      <div id="top" className="relative flex flex-col bg-paper pb-[72px] font-sans text-ink lg:pb-0">
        <Header />
        <main className="contents">
          <Hero />
          <Features />
          <Customers />
          <Pricing />
          <TheMath />
          <About />
          <Cta />
        </main>
        <Footer />
        <MobileBar />
      </div>
  );
}

/* ---------------- shared pieces ---------------- */

type Run = { text: string; accent?: boolean };
const EASE = [0.22, 1, 0.36, 1] as const;

function RevealHeading({ runs, dark = false }: { runs: Run[]; dark?: boolean }) {
  const t = useT();
  const reduce = useReducedMotion();
  const cls = `font-serif text-[40px] font-normal leading-[0.98] tracking-[-0.02em] lg:text-[76px] ${dark ? "text-paper" : "text-ink"}`;
  const accent = dark ? "text-ember" : "text-rust";
  const parts = runs.flatMap((r, i) => [
    ...(i > 0 ? [<span key={`s${i}`} className="sp"> </span>] : []),
    reduce ? (
      <span key={i} className={r.accent ? accent : undefined}>{t(r.text)}</span>
    ) : (
      <motion.span key={i} className={`inline-block ${r.accent ? accent : ""}`}
        variants={{ hidden: { opacity: 0, x: -150 }, show: { opacity: 1, x: 0, transition: { duration: 0.9, ease: EASE } } }}>
        {t(r.text)}
      </motion.span>
    ),
  ]);
  if (reduce) return <h2 className={cls}>{parts}</h2>;
  return (
    <motion.h2 className={cls} initial="hidden" whileInView="show" viewport={{ once: true, margin: "-80px 0px" }}
      variants={{ show: { transition: { staggerChildren: 0.08 } } }}>
      {parts}
    </motion.h2>
  );
}

function SectionHeader({ eyebrow, runs, intro, dark = false }: { eyebrow: string; runs: Run[]; intro?: string; dark?: boolean }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-6">
      <p className={`font-mono text-xs font-medium uppercase tracking-[0.12em] ${dark ? "text-ember" : "text-rust-deep"}`}>{t(eyebrow)}</p>
      <RevealHeading runs={runs} dark={dark} />
      {intro && <p className={`max-w-[680px] text-[17px] leading-[1.55] lg:text-[19px] ${dark ? "text-dust" : "text-body"}`}>{t(intro)}</p>}
    </div>
  );
}

function Ghost({ n, dark = false }: { n: string; dark?: boolean }) {
  return (
    <div className="pointer-events-none absolute right-6 top-6 flex select-none lg:right-20 lg:top-24" aria-hidden="true">
      <p className={`font-serif text-[128px] leading-[0.8] tracking-[-0.04em] lg:text-[280px] ${dark ? "text-paper/[0.07]" : "text-ink/[0.06]"}`}>{n}</p>
    </div>
  );
}

const BTN = "h-[58px] items-center justify-center rounded-[4px] px-[26px] text-[17px] font-semibold";
function Btn({ href, kind = "primary", children, className = "" }: { href: string; kind?: "primary" | "outline" | "outline-dark" | "accent"; children: ReactNode; className?: string }) {
  const El = href.startsWith("/") ? Link : "a";
  if (kind === "outline" || kind === "outline-dark") {
    return (
      <El href={href} className={`inline-flex ${className}`}>
        <span className={`inline-flex w-full border ${BTN} ${kind === "outline" ? "border-ink text-ink" : "border-paper/80 text-paper"}`}>{children}</span>
      </El>
    );
  }
  return <El href={href} className={`inline-flex ${BTN} ${kind === "accent" ? "bg-flame text-ink" : "bg-ink text-paper"} ${className}`}><span>{children}</span></El>;
}

function TextLink({ href, children, dark = false }: { href: string; children: ReactNode; dark?: boolean }) {
  const El = href.startsWith("/") ? Link : "a";
  return <div className="flex"><El href={href} className={`inline-block border-b-2 pb-0.5 text-base ${dark ? "border-paper text-paper" : "border-ink text-ink"}`}>{children}</El></div>;
}

const BTN_ROW = "flex flex-col gap-3 lg:flex-row lg:self-start";
const CONTENT = "relative mx-auto flex w-full max-w-[1280px] flex-col";

/* ---------------- header ---------------- */

function Header() {
  const t = useT();
  const links: { label: string; href: string; cls?: string }[] = [
    { label: "首页", href: "#top" },
    { label: "功能", href: "#features" },
    { label: "案例", href: "#customers" },
    { label: "价格@nav", href: "#pricing" },
    { label: "算一笔账", href: "#math" },
    { label: "关于", href: "#about", cls: "hidden lg:inline" },
  ];
  return (
    <header className="relative z-20 flex flex-col border-b border-line bg-paper">
      <div className="relative flex h-[116px] flex-wrap content-center items-center justify-between gap-x-6 gap-y-3 px-6 lg:h-24 lg:flex-nowrap lg:px-10">
        <a href="#top" className="flex items-center gap-2 py-[11px]" aria-label={t("WebDeck 首页")}>
          <LogoMark />
          <h1><Wordmark /></h1>
        </a>
        <nav className="no-scrollbar order-last flex w-full gap-6 overflow-x-auto lg:order-none lg:w-auto lg:gap-9">
          {links.map((l, i) => (
            <a key={l.label} href={l.href}
              className={`whitespace-nowrap text-[15px] font-medium leading-none transition-colors ${i === 0 ? "border-b-2 border-flame pb-1 text-ink" : "text-body hover:text-ink"} ${l.cls ?? ""}`}>
              {t(l.label)}
            </a>
          ))}
        </nav>
        <div className="flex items-center gap-6">
          <Link href={LOGIN} className="hidden text-[15px] font-medium text-ink lg:inline">{t("登录")}</Link>
          <LangSwitch />
          <Link href={SIGNUP} className="hidden h-12 items-center rounded-[4px] bg-ink px-[26px] text-[17px] font-semibold text-paper sm:inline-flex">{t("免费开始")}</Link>
        </div>
      </div>
    </header>
  );
}

/* ---------------- hero ---------------- */

function Hero() {
  const t = useT();
  return (
    <section className="hero-bg relative flex flex-col rounded-b-[40px] px-6 pb-16 pt-0 lg:rounded-b-[90px] lg:px-20 lg:pb-28 lg:pt-[77px]">
      <div className="relative mx-auto flex w-full max-w-[1280px] flex-col gap-6 lg:flex-row lg:gap-14">
        <div className="contents lg:flex lg:w-[664px] lg:shrink-0 lg:flex-col lg:gap-[61px]">
          <div className="order-1 flex flex-col gap-4 pt-5 lg:order-none lg:gap-6 lg:pt-0">
            <h1 className="font-serif text-[42px] font-normal leading-[0.95] tracking-[-0.02em] text-ink lg:text-[76px]">
              {t("一个链接发出的外贸方案，")}<span className="sp"> </span><span className="text-rust">{t("客户看到哪页你都知道")}</span>
            </h1>
            <p className="font-serif text-[20px] leading-[1.1] tracking-[-0.02em] text-body lg:text-[28px]">{t("资料喂进去，方案一句话生成；客户一打开，你的手机就响。")}</p>
          </div>
          <p className="order-3 max-w-[560px] text-[18px] leading-[1.5] text-body lg:order-none lg:text-[21px]">
            {t("知识库里放好产品目录、认证和报价，agent 只用真实数据写方案。发布成短链接和二维码，买家在 WhatsApp 里三秒打开，不用下载附件；每一页停留多久、从哪个国家打开、有没有被转发，后台都有记录。")}
          </p>
          <div className={`order-3 lg:order-none ${BTN_ROW}`}>
            <Btn href={SIGNUP}>{t("免费开始")}</Btn>
            <Btn href="#features" kind="outline">{t("先看看功能")}</Btn>
          </div>
          <div className="order-3 flex flex-col gap-7 border-t border-line pt-6 lg:order-none lg:grid lg:grid-cols-2">
            {[["适合谁", "1–30 人的外贸团队：工厂、贸易公司和出海品牌。"], ["发给谁", "海外买家。WhatsApp、邮件、二维码都能发，手机电脑都能打开。"]].map(([k, v]) => (
              <div key={k} className="flex flex-col gap-2">
                <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-ash">{t(k)}</p>
                <p className="text-[15px] leading-[1.5] text-ink">{t(v)}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="relative order-2 h-[374px] lg:order-none lg:h-auto lg:flex-1">
          <div role="img" aria-label={t("桌上夹着白纸的木质写字板")}
            className="absolute inset-y-0 left-[8%] right-0 rounded-[18px] bg-cover bg-center shadow-[0_30px_60px_-24px_rgba(22,20,15,.45)] lg:inset-y-[4%]"
            style={{ backgroundImage: `url(${IMG.hero})` }} />
          <div className="float-card absolute left-0 top-[5%] w-[230px] rounded-[18px] bg-card p-4 lg:top-[14%] lg:w-[240px]">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-semibold">{t("客户打开了方案 · 21:14")}</span>
              <span className="font-mono text-[10px] tracking-[0.1em] text-ash">WhatsApp</span>
            </div>
            <div className="mt-3 rounded-[11px] bg-sand px-3 py-2.5 text-[13px] leading-[1.4] text-ink">{t("Müller 正在看《K 系列橱柜方案》第 5 页：报价。")}</div>
            <p className="mt-2.5 text-[11px] text-stone">{t("在报价页停留了 2 分 40 秒。")}</p>
          </div>
          <div className="float-card absolute right-[6%] top-[6%] hidden w-[180px] flex-col gap-1 rounded-[18px] bg-card px-4 py-3 lg:flex">
            <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-ash">{t("本周")}</span>
            <span className="text-[14px] font-semibold">{t("发出 12 份 · 打开 9 份")}</span>
            <span className="text-[12px] text-stone">{t("最近一次打开 3 分钟前")}</span>
          </div>
          <div className="float-card absolute -right-2 bottom-[5%] w-[240px] rounded-[11px] bg-ink p-4 text-paper">
            <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-ember">{t("提醒 · 再次打开")}</p>
            <p className="mt-2 text-[15px] font-semibold">{t("Müller 第 3 次打开了方案")}</p>
            <p className="mt-1 text-[12px] text-dust">{t("新增 2 台设备 · 可能转给了老板")}</p>
            <div className="mt-3 flex items-center gap-2 border-t border-paper/10 pt-3 text-[12px] text-[#d8d2c4]">
              <span className="size-1.5 rounded-full bg-[#4caf73]" />{t("企业微信已通知业务员 Lin Wei")}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ---------------- 01 features ---------------- */

const FEATURES = [
  { Icon: LibraryBig, title: "知识库", tag: "起步版起", body: "导入 PDF 目录、Excel 报价和旧 PPT · 每个参数都带来源 · 审核过才会被引用。" },
  { Icon: Sparkles, title: "AI 写方案", tag: "起步版起", body: "一句话说清客户和产品 · 只用知识库里的事实 · 缺的数据标「待补充」，不编数字。" },
  { Icon: QrCode, title: "链接发布", tag: "起步版起", body: "短链接加二维码 · WhatsApp 里带预览卡片 · 可设密码和有效期，随时撤回。" },
  { Icon: BellRing, title: "打开提醒", tag: "团队版起", body: "客户首次打开 60 秒内通知 · 每页停留多久、从哪国打开一目了然。" },
  { Icon: Languages, title: "多语言", tag: "所有套餐", body: "德语、西语、阿语一键翻译 · 术语全程一致 · 按客户浏览器自动切换。" },
];

function Features() {
  const t = useT();
  return (
    <section id="features" className="relative flex scroll-mt-4 flex-col bg-chalk px-6 py-10 lg:px-20 lg:py-36">
      <div className="grain pointer-events-none absolute inset-0" aria-hidden="true" />
      <Ghost n="01" />
      <div className={`${CONTENT} gap-8 lg:gap-14`}>
        <SectionHeader eyebrow="01 — 功能" runs={[{ text: "PPT 附件做不到的事，" }, { text: "一个链接全做了。", accent: true }]}
          intro="每个套餐都含知识库、AI 写方案和链接发布。打开提醒和团队看板从团队版开始。" />
        <div className="grid grid-cols-1 gap-[14px] lg:grid-cols-5">
          {FEATURES.map(({ Icon, title, tag, body }) => (
            <a key={title} href="#pricing" className="feature-card relative isolate flex flex-col items-center gap-[14px] rounded-[28px] p-[26px] text-center">
              <span className="card-sheen absolute inset-0 -z-10 rounded-[28px]" aria-hidden="true" />
              <Icon size={28} strokeWidth={1.6} className="text-ember" />
              <h3 className="font-serif text-[20px] font-normal leading-[1.15] tracking-[-0.02em] text-paper lg:text-[22px]">{t(title)}</h3>
              <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-ember">{t(tag)}</p>
              <p className="text-[15px] leading-[1.5] text-dust">{t(body)}</p>
            </a>
          ))}
        </div>
        <TextLink href="#pricing">{t("对比全部套餐")}</TextLink>
        <TextLink href={SIGNUP}>{t("买家坚持要文件？方案也能一键导出 PDF")}</TextLink>
      </div>
    </section>
  );
}

/* ---------------- 02 example customer ---------------- */

function Customers() {
  const t = useT();
  return (
    <section id="customers" className="relative flex scroll-mt-4 flex-col bg-sand px-6 py-10 lg:px-20 lg:py-36">
      <Ghost n="02" />
      <div className={`${CONTENT} gap-8 lg:gap-14`}>
        <SectionHeader eyebrow="02 — 案例" runs={[{ text: "一份方案怎么从" }, { text: "石沉大海@hero", accent: true }, { text: "变成下单。" }]}
          intro="下面是一套示例配置，用来说明典型用法，不是真实客户数据。" />
        <div className="flex flex-col gap-8 rounded-[20px] bg-sand lg:flex-row lg:items-center lg:gap-14 lg:p-10">
          <div role="img" aria-label={t("笔记本电脑、咖啡杯和便签本放在木桌上")}
            className="aspect-[1.58/1] w-full shrink-0 rounded-[14px] bg-cover bg-center lg:w-[740px]" style={{ backgroundImage: `url(${IMG.desk})` }} />
          <Link href={SIGNUP} className="flex flex-col gap-4 lg:w-[404px]">
            <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-rust-deep">{t("示例 · 橱柜出口")}</p>
            <h3 className="font-serif text-[36px] font-normal leading-none tracking-[-0.02em] text-ink lg:text-[48px]">Kaiyue Cabinetry</h3>
            <p className="text-base leading-[1.55] text-body">{t("三位业务员，把同一份 K 系列橱柜方案发给二十位欧洲买家。后台显示谁打开了、谁在报价页停得最久、谁把链接转给了老板。业务员先跟进看了三遍报价的那位，而不是挨个群发「在吗」。")}</p>
            <div>
              {["德语版", "打开提醒", "报价页停留"].map((c) => (
                <span key={c} className="mb-2 mr-2 inline-block rounded-full border border-ink/50 px-3 py-1 text-[13px] text-body">{t(c)}</span>
              ))}
            </div>
            <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-ash">{t("3 位业务员 · 示例配置 ↗")}</p>
          </Link>
        </div>
        <TextLink href={SIGNUP}>{t("注册后用模板生成一份试试")}</TextLink>
      </div>
    </section>
  );
}

/* ---------------- 03 pricing ---------------- */

const PLANS = [
  { label: "起步", price: "¥199", unit: "/月", body: "单账号 · 知识库 50 个产品 · 方案不限量 · 导出带水印" },
  { label: "团队 · 最受欢迎", price: "¥99", unit: "/席·月", body: "3 席起 · 打开提醒 · 老板看板 · 无水印 · 自定义域名", hot: true },
  { label: "代搭建", price: "¥2,000", unit: "一次性", body: "把目录和旧 PPT 整理进知识库，配好品牌模板" },
];

function Pricing() {
  const t = useT();
  return (
    <section id="pricing" className="relative flex scroll-mt-4 flex-col bg-ink px-6 py-10 lg:px-20 lg:py-36">
      <Ghost n="03" dark />
      <div className={`${CONTENT} gap-10`}>
        <SectionHeader dark eyebrow="03 — 价格" runs={[{ text: "套餐每月" }, { text: "¥199", accent: true }, { text: "起。" }]}
          intro="所有套餐都含方案不限量和基础阅读追踪。按月付费，随时可以停。" />
        <div className="grid grid-cols-1 gap-[14px] pt-4 lg:grid-cols-3">
          {PLANS.map((p) => (
            <div key={p.label} className={`price-card relative isolate flex flex-col gap-2.5 rounded-[28px] px-7 py-6 ${p.hot ? "ring-1 ring-flame" : ""}`}>
              <span className="card-sheen absolute inset-0 -z-10 rounded-[28px]" aria-hidden="true" />
              <p className={`font-mono text-[11px] uppercase tracking-[0.12em] ${p.hot ? "text-rust-deep" : "text-ash"}`}>{t(p.label)}</p>
              <div className="flex items-end gap-2">
                <span className="font-serif text-[60px] leading-[0.9] tracking-[-0.02em] text-ink lg:text-[72px]">{p.price}</span>
                <span className="pb-1 text-[15px] text-body">{t(p.unit)}</span>
              </div>
              <p className="mt-1 text-[14px] leading-[1.5] text-body">{t(p.body)}</p>
            </div>
          ))}
        </div>
        <div className="flex flex-col gap-6 rounded-[28px] border border-paper/10 bg-soot px-7 py-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-col gap-2.5 lg:max-w-[560px]">
            <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-ember">{t("做独立站或外贸 SaaS？API")}</p>
            <p className="text-base leading-[1.55] text-dust">{t("按方案数计费，把方案生成和阅读追踪嵌进你自己的产品。即将推出。")}</p>
          </div>
          <div className="flex items-end gap-1.5">
            <span className="font-serif text-[60px] leading-[0.9] tracking-[-0.02em] text-paper lg:text-[72px]">{t("按量")}</span>
          </div>
        </div>
        <div className={BTN_ROW}>
          <Btn href={SIGNUP} kind="accent">{t("免费开始")}</Btn>
          <Btn href="#features" kind="outline-dark">{t("先看看功能")}</Btn>
        </div>
      </div>
    </section>
  );
}

/* ---------------- 04 the math ---------------- */

const SLIDERS = {
  proposals: { label: "每月发出的方案", min: 5, max: 300, step: 5, def: 40 },
  order: { label: "平均订单金额", min: 1000, max: 100000, step: 1000, def: 8000 },
  lift: { label: "及时跟进带来的成交率提升", min: 1, max: 10, step: 1, def: 2 },
} as const;
type SliderKey = keyof typeof SLIDERS;
const usd = (n: number) => "$" + n.toLocaleString("en-US");

function TheMath() {
  const t = useT();
  const { lang } = useLang();
  const [v, setV] = useState<Record<SliderKey, number>>({ proposals: SLIDERS.proposals.def, order: SLIDERS.order.def, lift: SLIDERS.lift.def });
  const monthly = Math.round(v.proposals * (v.lift / 100) * v.order);
  const yearly = monthly * 12;
  const shown: Record<SliderKey, string> = { proposals: String(v.proposals), order: usd(v.order), lift: `+${v.lift}%` };
  const yearlyLine = lang === "en" ? `${usd(yearly)} ${t("每年")}` : `${t("每年")} ${usd(yearly)}`;
  const formula = `${v.proposals} ${t("份")} × ${v.lift}% × ${usd(v.order)}`;

  return (
    <section id="math" className="relative flex scroll-mt-4 flex-col bg-ink px-6 py-10 lg:px-20 lg:py-36">
      <Ghost n="04" dark />
      <div className={`${CONTENT} gap-12 lg:gap-[88px]`}>
        <SectionHeader dark eyebrow="04 — 算一笔账" runs={[{ text: "石沉大海的方案，" }, { text: "比软件贵得多。", accent: true }]}
          intro="外贸丢单，常常不是因为价格，而是跟进晚了：客户盯着报价的那一刻，你并不知道。下面算一笔账。" />
        <div className="calc-panel grid grid-cols-1 gap-10 rounded-[20px] border border-paper/10 p-6 lg:grid-cols-2 lg:gap-[72px] lg:p-14">
          <div>
            <h3 className="font-serif text-[28px] font-normal leading-[1.05] tracking-[-0.02em] text-paper lg:text-[36px]">{t("及时跟进能多赚多少")}</h3>
            <p className="mt-2 text-[15px] text-dust">{t("拖动滑块填上你的数字，初始值只是示例。")}</p>
            <div className="mt-8 flex flex-col gap-8">
              {(Object.keys(SLIDERS) as SliderKey[]).map((k) => {
                const s = SLIDERS[k];
                const p = ((v[k] - s.min) / (s.max - s.min)) * 100;
                return (
                  <label key={k} className="flex flex-col gap-3">
                    <span className="flex items-center justify-between gap-4">
                      <span className="text-[15px] font-medium text-paper">{t(s.label)}</span>
                      <span className="font-mono text-xl text-ember">{shown[k]}</span>
                    </span>
                    <input type="range" className="range" min={s.min} max={s.max} step={s.step} value={v[k]}
                      onChange={(e) => setV((o) => ({ ...o, [k]: +e.target.value }))} style={{ "--p": `${p}%` } as CSSProperties} />
                  </label>
                );
              })}
            </div>
          </div>
          <div className="flex flex-col rounded-[20px] bg-paper p-8 lg:p-10">
            <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-ash">{t("每月可能多出的订单")}</p>
            <p className="mt-3 font-serif text-[64px] leading-[0.9] tracking-[-0.02em] text-ink lg:text-[88px]">{usd(monthly)}</p>
            <p className="mt-2 text-lg text-body">{t("/ 月")}</p>
            <p className="mt-4 text-xl font-semibold text-rust-deep">{yearlyLine}</p>
            <div className="my-5 border-t border-line" />
            <p className="font-mono text-xs tracking-[0.04em] text-stone">{formula}</p>
            <p className="mt-3 text-sm leading-[1.5] text-stone">{t("根据你填的数字估算，不是承诺。做法很简单：客户一打开就跟进，盯住他停留最久的那一页。")}</p>
            <Link href={SIGNUP} className="mt-6 inline-flex h-14 w-full items-center justify-center rounded-[4px] bg-ink px-[26px] text-[17px] font-semibold text-paper"><span>{t("免费开始")}</span></Link>
          </div>
        </div>
        <p className="text-[15px] text-dust">{t("打开提醒从团队版开始；起步版也能在后台看到每一页的停留时间。")}</p>
        <div className="flex"><Btn href="#features" kind="outline-dark">{t("看看功能")}</Btn></div>
      </div>
    </section>
  );
}

/* ---------------- 05 about ---------------- */

function About() {
  const t = useT();
  return (
    <section id="about" className="relative flex scroll-mt-4 flex-col bg-paper px-6 py-10 lg:px-20 lg:py-28">
      <Ghost n="05" />
      <div className={`${CONTENT} gap-10 lg:flex-row lg:gap-24`}>
        <div role="img" aria-label={t("拱门下摆着木椅的房间")}
          className="h-[360px] w-full shrink-0 rounded-t-[190px] bg-cover bg-center lg:h-[440px] lg:w-[380px]" style={{ backgroundImage: `url(${IMG.arch})` }} />
        <div className="flex flex-col gap-6 lg:w-[804px]">
          <SectionHeader eyebrow="05 — 关于" runs={[{ text: "做外贸网站的团队，" }, { text: "也来做方案。", accent: true }]} />
          <p className="max-w-[600px] text-[17px] leading-[1.55] text-body lg:text-[19px]">
            {t("WebDeck 来自一支给外贸企业做独立站的团队。见过太多 30MB 的 PPT 附件在 WhatsApp 里打不开、发出去就没了下文，于是把方案也做成网页：手机三秒打开，改一次所有链接同步，每一页谁看了都有记录。底层的 WebDeck 格式开源（MIT），你的方案不会被锁在我们这里。")}
          </p>
          <TextLink href={SIGNUP}>{t("注册试用")}</TextLink>
        </div>
      </div>
    </section>
  );
}

/* ---------------- CTA ---------------- */

function Cta() {
  const t = useT();
  return (
    <section className="relative flex flex-col bg-sand px-6 py-16 lg:px-20 lg:py-28">
      <div className="grain pointer-events-none absolute inset-0" aria-hidden="true" />
      <div className={`${CONTENT} gap-8`}>
        <div className="flex flex-col gap-6">
          <RevealHeading runs={[{ text: "把下一份方案" }, { text: "发成链接吧。", accent: true }]} />
          <p className="text-[17px] text-body">{t("注册五分钟就能发出第一份方案。资料整理和品牌模板，也可以交给我们。")}</p>
        </div>
        <div className={BTN_ROW}>
          <Btn href={SIGNUP}>{t("免费开始")}</Btn>
          <Btn href={LOGIN} kind="outline">{t("登录")}</Btn>
        </div>
      </div>
    </section>
  );
}

/* ---------------- footer ---------------- */

function Footer() {
  const t = useT();
  const cols: { title: string; items: { label: string; href?: string }[] }[] = [
    { title: "产品", items: [{ label: "功能", href: "#features" }, { label: "案例", href: "#customers" }, { label: "价格@nav", href: "#pricing" }, { label: "算一笔账", href: "#math" }, { label: "关于", href: "#about" }] },
    { title: "模块", items: ["知识库", "AI 写方案", "链接发布", "打开提醒", "多语言", "团队看板"].map((label) => ({ label, href: "#features" })) },
    { title: "账号", items: [{ label: "登录", href: LOGIN }, { label: "注册", href: SIGNUP }] },
    { title: "开源", items: [{ label: "WebDeck 格式与运行时 · MIT 协议" }, { label: "每份方案都是一个 HTML 文件，随时可以带走。" }] },
  ];
  return (
    <footer className="flex flex-col gap-12 bg-paper px-6 pb-10 pt-[72px] lg:px-20">
      <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-12 lg:flex-row">
        <div className="flex flex-col gap-4 lg:w-[272px] lg:shrink-0">
          <div className="flex items-center gap-2"><LogoMark className="size-[30px]" /><Wordmark /></div>
          <p className="text-base leading-[1.55] text-body">{t("外贸方案：一句话生成、一个链接发出、每一页都知道客户看了多久。")}</p>
          <div className="flex"><a href="#pricing" className="border-b border-ink text-[15px] text-ink">{t("产品目录和旧 PPT？我们帮你导进知识库。")}</a></div>
        </div>
        {cols.map((c) => (
          <div key={c.title} className="flex flex-col gap-3 lg:w-[194px]">
            <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-ash">{t(c.title)}</p>
            {c.items.map((it) => (
              <div key={it.label} className="flex">
                {it.href ? (
                  it.href.startsWith("/") ? <Link href={it.href} className="border-b border-ink text-base text-ink">{t(it.label)}</Link>
                    : <a href={it.href} className="border-b border-ink text-base text-ink">{t(it.label)}</a>
                ) : <span className="text-base text-body">{t(it.label)}</span>}
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-7">
        <p className="font-display text-[56px] leading-[0.8] tracking-[-0.04em] text-ink lg:text-[204px]">WebDeck<span className="text-flame">.</span></p>
        <div className="flex flex-col gap-4 border-t border-line pt-6 lg:flex-row lg:items-center lg:justify-between">
          <p className="text-[15px] text-stone">© 2026 WebDeck</p>
          <p className="text-[15px] text-stone">{t("方案阅读页不设第三方 Cookie。")}</p>
        </div>
      </div>
    </footer>
  );
}

function MobileBar() {
  const t = useT();
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 flex h-[72px] items-center justify-between gap-3 bg-ink px-6 lg:hidden">
      <Link href={LOGIN} className="text-[15px] font-medium text-paper">{t("登录")}</Link>
      <Link href={SIGNUP} className="inline-flex h-11 items-center justify-center rounded-[4px] bg-flame px-[26px] text-[17px] font-semibold text-ink"><span>{t("免费开始")}</span></Link>
    </div>
  );
}
