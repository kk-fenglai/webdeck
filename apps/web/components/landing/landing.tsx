"use client";
import "./landing.css";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, type FormEvent, type ReactNode } from "react";
import { useLang, useT } from "@/components/i18n";

const SIGNUP = "/login?mode=register";
const LOGIN = "/login";
const KIND_COOKIE = "project_kind";
const U = (id: string, w: number) => `https://images.unsplash.com/photo-${id}?w=${w}&q=80&auto=format&fit=crop`;

const NAV = [
  { label: "功能", href: "#services" },
  { label: "流程", href: "#steps" },
  { label: "角色@nav", href: "#roles" },
  { label: "问答", href: "#faq" },
  { label: "示例", href: "#cases" },
  { label: "登录", href: LOGIN },
];

const SLIDES = [
  { img: "1541746972996-4e0b0f43e02a", eyebrow: "你好！外贸方案", title: "一句话写出外贸方案" },
  { img: "1714974528737-3e6c7e4d11af", eyebrow: "你好！部门汇报", title: "资料拖进来，汇报就有了" },
  { img: "1630487656049-6db93a53a7e9", eyebrow: "你好！阅读追踪", title: "客户看到哪页你都知道" },
];

const KINDS = [
  { kind: "proposal", label: "外贸方案" },
  { kind: "report", label: "部门汇报" },
];

const STATS = [
  { label: "手机打开", value: "3 秒" },
  { label: "首次打开提醒", value: "60 秒" },
  { label: "要下载的附件", value: "0" },
];

const ICONS: ReactNode[] = [
  <><path d="M4 18 18 4" /><path d="M6 6h6v6" /></>,
  <><circle cx="9" cy="8" r="4" /><path d="M2 21a7 7 0 0 1 14 0" /></>,
  <><rect x="3" y="4" width="7" height="7" /><rect x="14" y="13" width="7" height="7" /><path d="M10 7h4a3 3 0 0 1 3 3v3" /></>,
  <><path d="M3 12a9 9 0 0 1 15-6.7L21 8" /><path d="M21 3v5h-5" /><path d="M21 12a9 9 0 0 1-15 6.7L3 16" /><path d="M3 21v-5h5" /></>,
];
const SERVICES = [
  { title: "知识库", body: "导入 PDF 目录、Excel 报价和旧 PPT，每个参数都带来源，审核过才会被引用。" },
  { title: "AI 写方案", body: "一句话说清客户和产品，只用知识库里的事实；缺的数据标「待补充」，不编数字。" },
  { title: "链接发布", body: "短链接加二维码，WhatsApp 里带预览卡片；可设密码和有效期，随时撤回。" },
  { title: "打开提醒", body: "客户首次打开 60 秒内通知你，每页停留多久、从哪国打开一目了然。" },
];

const STEPS = [
  { title: "把目录和报价放进知识库", who: "业务员", time: "约 10 分钟" },
  { title: "一句话生成方案", who: "AI", time: "约 1 分钟" },
  { title: "挑一个封面和主题", who: "业务员", time: "约 1 分钟" },
  { title: "发出链接或二维码", who: "业务员", time: "3 秒" },
  { title: "客户打开时收到提醒", who: "销售主管", time: "60 秒内" },
];

const ROLES = [
  { img: "1506863530036-1efeddceb993", role: "业务员", task: "写方案、发链接" },
  { img: "1581841064838-a470c740e8ee", role: "销售主管", task: "看谁打开了方案" },
  { img: "1714462396046-29272a3cb549", role: "老板", task: "看团队看板" },
  { img: "1684598273404-2d94d7a7ce2f", role: "部门负责人", task: "写月度汇报" },
  { img: "1532171875345-9712d9d4f65a", role: "管理员", task: "管部门和权限" },
  { img: "1603775020644-eb8decd79994", role: "海外买家", task: "在手机上打开链接" },
];

const FAQ = [
  { q: "买家坚持要文件怎么办？", a: "方案可以一键导出 PDF，内容和链接里的一样。" },
  { q: "AI 会编数字吗？", a: "不会。它只用知识库里审核过的资料，缺的数据会标「待补充」，等你来填。" },
  { q: "内部汇报也能用吗？", a: "能。部门汇报和外贸方案用同一个创作区，按部门设置谁能看、谁能改。" },
  { q: "我的方案会被锁在这里吗？", a: "不会。WebDeck 格式开源（MIT），每份方案都是一个 HTML 文件，随时可以带走。" },
];

const CASES = [
  { img: "1511376979163-f804dff7ad7b", tag: "示例 · 橱柜出口", title: "一份方案，二十位买家", more: "三位业务员先跟进在报价页停留最久的那位买家。" },
  { img: "1507206130118-b5907f817163", tag: "示例 · 部门汇报", title: "销售部的季度汇报", more: "拖入 Excel 和周报，AI 起草，每个数字都标了出处。" },
  { img: "1568992687947-868a62a9f521", tag: "示例 · 多语言", title: "德语买家看德语版", more: "同一份方案翻成德语，术语全程一致。" },
];

const ALERTS = [
  { img: "1532170579297-281918c8ae72", name: "Lukas Müller", city: "Berlin", text: "Müller 正在看《K 系列橱柜方案》第 5 页：报价，已经停留 2 分 40 秒。" },
  { img: "1654765437547-6b572f52ee1a", name: "Sofía Ruiz", city: "Madrid", text: "Sofía 第 3 次打开了方案，新增 2 台设备，可能转给了老板。" },
  { img: "1612242879330-cd06b2696e56", name: "Omar Haddad", city: "Dubai", text: "Omar 在手机上看完了全部 8 页，最后停在付款条款。" },
  { img: "1606143412458-acc5f86de897", name: "Emma Clarke", city: "London", text: "企业微信已通知业务员 Lin Wei：Emma 刚刚打开了方案。" },
];
const CHANNELS = ["WhatsApp", "邮件@channel", "微信", "二维码", "PDF"];

const GUIDES = [
  { img: "1517048676732-d65bc937f952", cat: "知识库", title: "怎样把旧 PPT 和报价单导进知识库", who: "适合：业务员" },
  { img: "1553028826-f4804a6dba3b", cat: "方案", title: "一句话该怎么写，AI 才写得准", who: "适合：业务员" },
  { img: "1524508762098-fd966ffb6ef9", cat: "汇报", title: "部门月报：从一堆 Excel 到一份汇报", who: "适合：部门负责人" },
  { img: "1563461660947-507ef49e9c47", cat: "跟进", title: "客户都打开了，先跟进哪一位", who: "适合：销售主管" },
];

const FOOT = [
  { title: "产品", links: NAV.slice(0, 5) },
  { title: "账号", links: [{ label: "登录", href: LOGIN }, { label: "注册", href: SIGNUP }] },
];

export function Landing() {
  useEffect(initPage, []);
  return (
    <main className="landing relative min-h-screen bg-white text-[#03041c] font-sans">
      <Hero />
      <About />
      <Stats />
      <Services />
      <Steps />
      <Roles />
      <Faq />
      <Cases />
      <Alerts />
      <Guides />
      <Footer />
    </main>
  );
}

/** Drives the slider, select, menu, accordion, dots, reveal and sticky bar; every listener is torn down on unmount. */
function initPage() {
  const ac = new AbortController();
  const on = { signal: ac.signal };
  const $$ = <E extends Element = HTMLElement>(s: string, r: ParentNode = document) => Array.from(r.querySelectorAll<E>(s) as NodeListOf<E>);
  const $ = <E extends Element = HTMLElement>(s: string) => document.querySelector<E>(s);
  const slides = $$(".hero-slide");
  const count = $("#hero-count");
  let cur = 0;
  const timer = slides.length > 1 ? setInterval(() => {
    if ($(".hero-options.open") || slides[cur].contains(document.activeElement)) return;
    slides[cur].classList.remove("is-on");
    cur = (cur + 1) % slides.length;
    slides[cur].classList.add("is-on");
    if (count) count.textContent = "0" + (cur + 1);
  }, 6000) : undefined;
  $$(".hero-select").forEach((b) => {
    const list = b.nextElementSibling as HTMLElement;
    b.addEventListener("click", () => list.classList.toggle("open"), on);
    $$("li", list).forEach((li) => li.addEventListener("click", () => {
      b.querySelector(".hero-select-value")!.textContent = li.textContent;
      b.dataset.kind = li.dataset.kind;
      list.classList.remove("open");
    }, on));
  });
  document.addEventListener("click", (e) => {
    if (!(e.target as Element).closest(".hero-cell")) $$(".hero-options.open").forEach((l) => l.classList.remove("open"));
  }, on);
  const panel = $("#menu-panel"), close = $("#menu-close");
  if (panel && close) {
    $$(".menu-btn").forEach((b) => b.addEventListener("click", () => panel.classList.add("open"), on));
    close.addEventListener("click", () => panel.classList.remove("open"), on);
    $$("a", panel).forEach((a) => a.addEventListener("click", () => panel.classList.remove("open"), on));
  }
  $$(".faq-btn").forEach((b) => b.addEventListener("click", () => {
    const item = b.closest(".faq-item")!;
    const was = item.classList.contains("is-open");
    $$(".faq-item").forEach((i) => { i.classList.remove("is-open"); i.querySelector(".faq-btn")!.setAttribute("aria-expanded", "false"); });
    if (!was) { item.classList.add("is-open"); b.setAttribute("aria-expanded", "true"); }
  }, on));
  const pick = (dots: Element, fn: (i: number) => void) => $$(".dot", dots).forEach((d, i, all) => d.addEventListener("click", () => {
    all.forEach((x) => x.classList.remove("is-on"));
    d.classList.add("is-on");
    fn(i);
  }, on));
  const td = $("#team-dots"), track = $("#team-track");
  if (td && track) pick(td, (i) => { track.style.transform = `translateX(${i * -600}px)`; });
  const qd = $("#t-dots");
  if (qd) pick(qd, (i) => $$(".t-slide").forEach((s, n) => s.classList.toggle("is-on", n === i)));
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { rootMargin: "-40px" });
  $$(".reveal").forEach((el) => io.observe(el));
  const bar = $("#nav-bar"), hero = $("#hero");
  const onScroll = () => { if (bar && hero) bar.classList.toggle("stuck", window.scrollY > hero.offsetHeight * 0.6); };
  window.addEventListener("scroll", onScroll, { passive: true, signal: ac.signal });
  onScroll();
  return () => { clearInterval(timer); ac.abort(); io.disconnect(); };
}

function Squiggle({ color = "#f50963" }: { color?: string }) {
  return (
    <svg className="squiggle" viewBox="0 0 240 18" fill="none" preserveAspectRatio="none" aria-hidden="true">
      <path d="M3 14C60 5 150 3 237 6C170 7 90 9 26 15" stroke={color} strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

function Pink({ children }: { children: ReactNode }) {
  return <span className="relative inline-block text-[#f50963]">{children}<Squiggle /></span>;
}

/** Chinese runs on without spaces between heading fragments; English needs them. */
function useSp() {
  return useLang().lang === "en" ? " " : "";
}

const H2 = "font-display text-[40px] font-bold leading-[44px] tracking-[-2.8px] md:text-[70px] md:leading-[70px]";

function Arrow({ size = 16 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14" /><path d="m12 5 7 7-7 7" /></svg>;
}

function Chevron() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>;
}

function A({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  return href.startsWith("/") ? <Link href={href} className={className}>{children}</Link> : <a href={href} className={className}>{children}</a>;
}

function Logo({ id }: { id: string }) {
  const t = useT();
  return (
    <a href="#" aria-label={t("WebDeck 首页")} className="block whitespace-nowrap">
      <svg width="36" height="42" viewBox="0 0 36 42" className="mr-2 inline-block align-middle" aria-hidden="true">
        <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop stopColor="#f50963" /><stop offset="1" stopColor="#6364db" /></linearGradient></defs>
        <rect x="10" y="4" width="24" height="18" fill="#6364db" />
        <rect x="2" y="14" width="26" height="22" fill={`url(#${id})`} />
      </svg>
      <span className="font-display align-middle text-[28px] font-bold leading-[28px]">webdeck.</span>
    </a>
  );
}

function LangSwitch() {
  const { lang, setLang } = useLang();
  return (
    <>
      <button type="button" className="lang-btn" data-lang="en" aria-pressed={lang === "en"} onClick={() => setLang("en")}>EN</button>
      <span className="opacity-40">/</span>
      <button type="button" className="lang-btn" data-lang="zh" aria-pressed={lang === "zh"} onClick={() => setLang("zh")}>中文</button>
    </>
  );
}

function MenuButton() {
  const t = useT();
  return (
    <button type="button" aria-label={t("打开菜单")} className="menu-btn flex size-10 flex-col items-end justify-center gap-[6px] text-[20px] leading-[56px]">
      <span className="block h-[2px] w-7 bg-current"></span><span className="block h-[2px] w-5 bg-current"></span><span className="block h-[2px] w-7 bg-current"></span>
    </button>
  );
}

function Hero() {
  const t = useT();
  return (
    <div className="relative">
      <div id="site-top" className="absolute inset-x-0 top-0 z-30 h-0 text-white">
        <div className="hidden h-[36px] items-center border-b border-white/10 md:flex">
          <div className="mx-auto flex w-full max-w-[1200px] items-center px-3 text-[14px] font-medium text-white/70 font-display">
            <span className="border-r border-white/10 pr-5 leading-[36px]">{t("WebDeck 格式开源 · MIT")}</span>
            <span className="border-r border-white/10 px-5 leading-[36px]">{t("手机三秒打开")}</span>
            <span className="px-5 leading-[36px]">{t("方案阅读页不设第三方 Cookie")}</span>
          </div>
        </div>
        <div id="nav-bar" className="border-b border-white/10">
          <header className="mx-auto hidden h-[58px] w-full max-w-[1200px] items-center justify-between px-3 md:flex">
            <Logo id="wd-l" />
            <div className="text-[16px] font-medium font-display">
              {NAV.map((l) => <A key={l.label} href={l.href} className="ml-[44px] inline-block transition-colors duration-300 hover:text-[#6364db]">{t(l.label)}</A>)}
            </div>
            <MenuButton />
          </header>
          <div className="flex h-[58px] items-center justify-between px-3 md:hidden">
            <Logo id="wd-m" />
            <MenuButton />
          </div>
        </div>
        <div id="lang-wrap" className="absolute right-[64px] top-[16px] flex items-center gap-2 text-[14px] font-medium font-display md:right-[calc(50%-588px)] md:top-[6px]" role="group" aria-label={t("语言@nav")}><LangSwitch /></div>
      </div>
      <div id="menu-panel" className="fixed inset-y-0 right-0 z-50 w-[300px] max-w-full flex-col gap-5 bg-white p-8 text-[#03041c]">
        <button id="menu-close" type="button" aria-label={t("关闭菜单")} className="self-end text-[28px] leading-none">×</button>
        {NAV.map((l) => <A key={l.label} href={l.href} className="font-display text-[24px] font-bold leading-[29px]">{t(l.label)}</A>)}
      </div>
      <div id="hero" className="relative h-[750px] overflow-hidden bg-[#03041c] text-white md:h-[950px]">
        {SLIDES.map((s, i) => (
          <div key={s.img} className={`hero-slide absolute inset-0 bg-[#171871] ${i === 0 ? "is-on" : ""}`}>
            <img src={U(s.img, 1800)} alt={t("团队正在开会讨论")} className="absolute inset-0 h-full w-full object-cover opacity-60 mix-blend-luminosity" />
            <div className="relative flex h-full flex-col items-center justify-end px-5 pb-[110px] text-center text-white md:pb-[310px]">
              <span className="mb-[5px] text-[12px] font-medium uppercase leading-[26px] tracking-[8px] font-display md:text-[16px]">{t(s.eyebrow)}</span>
              <h3 className="font-display max-w-[1176px] text-[30px] font-bold leading-[34px] md:text-[100px] md:leading-[100px] md:tracking-[-3px]">{t(s.title)}</h3>
              <HeroForm />
            </div>
          </div>
        ))}
        <div className="absolute right-[25px] top-1/2 z-20 hidden items-center gap-2 text-[16px] font-bold font-display md:flex"><span id="hero-count">01</span><span className="block h-[2px] w-[50px] bg-[#f50963]"></span></div>
        <div className="absolute bottom-[32px] left-1/2 z-20 hidden h-[40px] w-[24px] -translate-x-1/2 rounded-full border-2 border-white/70 md:block"><span className="mouse-dot"></span></div>
      </div>
    </div>
  );
}

function HeroForm() {
  const t = useT();
  const router = useRouter();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = e.currentTarget;
    const kind = f.querySelector<HTMLElement>(".hero-select")?.dataset.kind;
    if (kind) document.cookie = `${KIND_COOKIE}=${kind}; path=/; max-age=31536000; samesite=lax`;
    const q = new URLSearchParams({ mode: "register" });
    for (const k of ["email", "name"]) {
      const v = String(new FormData(f).get(k) ?? "").trim();
      if (v) q.set(k, v);
    }
    router.push(`${LOGIN}?${q}`);
  };
  return (
    <form className="hero-form relative mt-[26px] w-full max-w-[770px] rounded-[30px] bg-white p-3 text-[#03041c] md:h-[70px] md:rounded-[40px] md:p-0" onSubmit={submit}>
      <div className="flex flex-wrap items-center md:h-[70px]">
        <div className="hero-cell"><input type="text" name="name" autoComplete="name" placeholder={t("你的姓名")} aria-label={t("你的姓名")} className="hero-input font-display" /></div>
        <div className="hero-cell"><input type="email" name="email" autoComplete="email" placeholder={t("你的邮箱")} aria-label={t("你的邮箱")} className="hero-input font-display" /></div>
        <div className="hero-cell relative">
          <button type="button" className="hero-select font-display" aria-haspopup="listbox"><span className="hero-select-value">{t("你要做什么")}</span><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg></button>
          <ul className="hero-options font-display">{KINDS.map((k) => <li key={k.kind} data-kind={k.kind}>{t(k.label)}</li>)}</ul>
        </div>
      </div>
      <button type="submit" className="font-display mt-2 flex h-[50px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-[30px] bg-[#f50963] text-[14px] font-bold leading-[26px] text-white transition-colors duration-300 hover:bg-[#03041c] md:absolute md:right-[10px] md:top-[10px] md:mt-0 md:w-[170px]">{t("免费开始")}<Arrow /></button>
    </form>
  );
}

function About() {
  const t = useT();
  const sp = useSp();
  return (
    <section className="py-[120px]">
      <div className="mx-auto flex max-w-[1200px] flex-col gap-10 px-3 md:flex-row md:gap-0">
        <div className="reveal relative md:w-[600px]">
          <h3 className="expert font-display absolute left-[-34px] top-[40px] hidden text-[100px] font-bold uppercase leading-[120px] md:block">{t("链接")}</h3>
          <img src={U("1590649849991-e9af438ea77d", 900)} alt={t("有人在电脑前看方案")} className="relative ml-0 aspect-[0.74] w-full object-cover md:ml-[70px] md:w-[406px]" />
          <div className="absolute bottom-0 right-0 w-[170px] bg-white px-[31px] pb-[8px] pt-[15px] shadow-[0_30px_50px_rgba(3,4,28,0.1)] md:bottom-[30px] md:right-[20px]">
            <h4 className="font-display bg-clip-text text-[80px] font-bold leading-[80px] text-transparent [background-image:linear-gradient(78.5deg,#5a5bff_23.32%,#f43d55_83.37%)]">60</h4>
            <p className="font-display text-[20px] font-bold leading-[26px] text-[#03041c]">{t("秒内收到首次打开提醒")}</p>
          </div>
        </div>
        <div className="reveal md:w-[576px]">
          <span className="font-display text-[12px] font-bold uppercase leading-[26px] tracking-[1px] text-[#03041c]"><i className="not-italic">• </i>{t("为什么做 WebDeck")}</span>
          <h3 className={`${H2} text-[#03041c]`}>{t("把 PPT 附件")}<br />{t("换成")}{sp}<Pink>{t("一个链接")}</Pink></h3>
          <p className="mt-[30px] max-w-[481px] text-[16px] leading-[24px] tracking-[-0.32px] text-[#525258]">{t("30MB 的 PPT 在 WhatsApp 里打不开，发出去就没了下文。WebDeck 把方案和汇报做成网页：手机三秒打开，改一次所有链接同步，每一页谁看了、看了多久都有记录。")}</p>
          <div className="mt-[30px] flex flex-wrap items-center gap-3">
            <span className="size-10 rounded-full bg-[linear-gradient(135deg,#6364db,#f50963)]"></span>
            <h3 className="text-[16px] leading-[19.2px] text-[#525258]">{t("你好，我们是")}{sp}<span className="font-bold text-[#03041c]">{t("WebDeck 团队。")}</span></h3>
            <span className="rounded-full border-2 border-[#eaeaef] px-5 text-[12px] font-medium uppercase leading-[26px] text-[#03041c]">{t("来自做外贸独立站的团队")}</span>
          </div>
          <Link href={SIGNUP} className="font-display mt-10 inline-block bg-[#f50963] px-[30px] py-[10px] text-[16px] font-bold leading-[26px] tracking-[-0.32px] text-white transition-colors duration-300 hover:bg-[#03041c]">{t("免费开始")}</Link>
        </div>
      </div>
    </section>
  );
}

function Stats() {
  const t = useT();
  return (
    <section className="pb-[110px]">
      <div className="mx-auto max-w-[1200px] px-3">
        <div className="stats-band reveal relative overflow-hidden bg-[#03041c] py-10">
          <div className="relative flex flex-wrap gap-y-6 px-10 md:gap-y-0">
            {STATS.map((s) => (
              <div key={s.label} className="w-full text-center md:w-1/3"><p className="font-display text-[16px] font-bold uppercase leading-[26px] text-[#a3a3aa]">{t(s.label)}</p><h3 className="font-display text-[50px] font-bold uppercase leading-[60px] text-white">{t(s.value)}</h3></div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function Services() {
  const t = useT();
  const sp = useSp();
  return (
    <div id="services" className="relative scroll-mt-[58px]">
      <div className="mx-auto max-w-[1200px] px-3 pb-[30px]">
        <div className="flex flex-wrap items-end justify-between gap-y-5">
          <h3 className={`${H2} w-full max-w-[680px] text-[#03041c]`}>{t("方案和汇报，")}<br />{t("在这里")}{sp}<Pink>{t("一次做完")}</Pink>{t("。")}</h3>
          <div className="w-full md:w-auto"><a href="#steps" className="font-display inline-flex items-center gap-1 border-b border-[#03041c] text-[14px] font-bold leading-[26px] tracking-[-0.28px] text-[#03041c]">{t("看看怎么用")}<Arrow /></a></div>
        </div>
        <div className="mt-[40px] flex flex-wrap gap-6">
          {SERVICES.map((s, i) => (
            <div key={s.title} className={`reveal d${i} w-full border border-[#eaeaef] pb-[50px] pl-[30px] pr-[25px] pt-[50px] md:w-[calc(25%-18px)]`}>
              <svg width="40" height="40" viewBox="0 0 24 24" fill="#e6e6fa" stroke="#6364db" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONS[i]}</svg>
              <h3 className="font-display mt-[24px] text-[24px] font-bold leading-[28.8px] text-[#03041c]"><Link href={SIGNUP} className="transition-colors duration-300 hover:text-[#f50963]">{t(s.title)}</Link></h3>
              <p className="mt-[12px] text-[16px] leading-[22.4px] text-[#525258]">{t(s.body)}</p>
              <Link href={SIGNUP} className="font-display mt-[30px] inline-flex h-[40px] items-center gap-1 border border-[#eaeaef] px-[18px] text-[14px] font-medium leading-[26px] text-[#03041c] transition-colors duration-300 hover:border-[#03041c] hover:bg-[#03041c] hover:text-white">{t("试一试")}<Chevron /></Link>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Steps() {
  const t = useT();
  const sp = useSp();
  return (
    <section id="steps" className="mt-[90px] scroll-mt-[58px] bg-[#f0f0f5] pb-[125px] pt-[100px]">
      <div className="mx-auto max-w-[1200px] px-3">
        <h3 className={`${H2} max-w-[880px] text-[#03041c]`}>{t("从资料到")}{sp}<Pink>{t("成交")}</Pink><br />{t("只要五步。")}</h3>
        <div className="mt-[60px] flex flex-col gap-[10px]">
          {STEPS.map((s) => (
            <div key={s.title} className="reveal flex flex-wrap items-center justify-between gap-y-3 bg-white px-5 py-[13px] shadow-[0_1px_2px_rgba(3,4,28,0.08)] md:px-10">
              <h3 className="font-display w-full text-[20px] font-bold leading-[24px] text-[#03041c] md:w-[400px]"><Link href={SIGNUP} className="transition-colors duration-300 hover:text-[#f50963]">{t(s.title)}</Link></h3>
              <span className="font-display flex w-full items-center gap-2 text-[14px] font-medium leading-[26px] text-[#525258] md:w-[180px]"><i className="size-6 rounded-full bg-[linear-gradient(135deg,#6364db,#f50963)]"></i>{t(s.who)}</span>
              <span className="font-display w-full text-[14px] font-medium leading-[26px] text-[#525258] md:w-[200px]">{t(s.time)}</span>
              <Link href={SIGNUP} className="font-display inline-flex h-[40px] w-full items-center gap-1 whitespace-nowrap border border-[#eaeaef] px-[18px] text-[14px] font-medium leading-[26px] tracking-[-0.28px] text-[#03041c] transition-colors duration-300 hover:border-[#03041c] hover:bg-[#03041c] hover:text-white md:w-[140px]">{t("去试试")}<Chevron /></Link>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Roles() {
  const t = useT();
  const sp = useSp();
  return (
    <div id="roles" className="scroll-mt-[58px] pt-[115px]">
      <div className="mx-auto max-w-[1200px] px-3 pb-[40px]">
        <div className="flex flex-wrap items-end justify-between gap-y-5">
          <h3 className={`${H2} text-[#03041c]`}>{t("一个工作台，")}{sp}<Pink>{t("每个角色")}</Pink><br />{t("都用得上")}</h3>
          <div className="w-full md:w-auto"><Link href={SIGNUP} className="font-display inline-flex items-center gap-1 border-b border-[#03041c] text-[14px] font-bold leading-[26px] tracking-[-0.28px] text-[#03041c]">{t("注册试用")}<Arrow /></Link></div>
        </div>
        <div className="mt-[60px] overflow-hidden">
          <div id="team-track" className="flex gap-6 transition-transform duration-500">
            {ROLES.map((r) => (
              <div key={r.role} className="w-[276px] shrink-0">
                <img src={U(r.img, 700)} alt={t(r.role)} className="h-[320px] w-full object-cover" loading="lazy" />
                <h3 className="mt-[19px] text-[20px] font-bold leading-[22px] text-[#03041c]">{t(r.role)}</h3>
                <span className="font-display mt-2 block text-[12px] font-medium uppercase leading-[12px] text-[#525258]">{t(r.task)}</span>
              </div>
            ))}
          </div>
        </div>
        <div id="team-dots" className="mt-[30px] flex justify-center gap-3"><button type="button" className="dot is-on" aria-label={t("查看第 1 页角色")}></button><button type="button" className="dot" aria-label={t("查看第 2 页角色")}></button></div>
      </div>
    </div>
  );
}

function Faq() {
  const t = useT();
  return (
    <section id="faq" className="scroll-mt-[58px] py-[88px]">
      <div className="mx-auto flex max-w-[1200px] flex-col gap-8 px-3 md:flex-row md:gap-0">
        <h3 className="faq-side reveal font-display hidden w-[300px] shrink-0 text-[200px] font-bold uppercase leading-[240px] text-[rgba(213,213,223,0.5)] md:block">{t("问答")}</h3>
        <div className="w-full md:w-[876px]">
          {FAQ.map((f, i) => (
            <div key={f.q} className={`faq-item reveal border-b border-[#eaeaef] bg-white ${i === 0 ? "is-open rounded-t-[6px]" : ""}`}>
              <h2 className="font-display text-[36px] font-bold leading-[43.2px]">
                <button type="button" className="faq-btn font-display flex w-full items-center justify-between py-[25px] text-left text-[20px] font-bold leading-[31.2px] text-[#03041c] md:text-[26px]" aria-expanded={i === 0}>
                  <span><i className="not-italic">• </i>{t(f.q)}</span><span className="faq-sign" aria-hidden="true"></span>
                </button>
              </h2>
              <div className="faq-a"><p className="pb-[34px] pl-[25px] pr-[30px] text-[16px] leading-[26px] text-[#525258]">{t(f.a)}</p></div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Cases() {
  const t = useT();
  const sp = useSp();
  return (
    <div id="cases" className="scroll-mt-[58px] bg-[#03041c] pb-[80px] pt-[120px] text-white">
      <div className="mx-auto max-w-[1200px] px-3">
        <h3 className={`${H2} max-w-[780px]`}>{t("三个")}{sp}<Pink>{t("示例")}</Pink>{sp}{t("看看大家怎么用")}</h3>
        <div className="mt-[60px] flex flex-col gap-[10px] md:flex-row">
          {CASES.map((c) => (
            <div key={c.title} className="work-card reveal relative h-[650px] w-full overflow-hidden md:w-auto md:flex-1">
              <img src={U(c.img, 900)} alt={t(c.title)} className="absolute inset-0 h-full w-full object-cover" loading="lazy" />
              <span className="absolute inset-0 bg-[rgba(3,4,28,0.35)]"></span>
              <div className="relative px-[40px] pt-[44px]">
                <span className="font-display block text-[12px] font-bold uppercase leading-[26px] tracking-[3px]"><i className="not-italic">• </i>{t(c.tag)}</span>
                <h3 className="font-display mt-1 text-[28px] font-bold leading-[33.6px]"><Link href={SIGNUP}>{t(c.title)}</Link></h3>
              </div>
              <span className="work-more absolute inset-x-[40px] bottom-[20px] text-[16px] leading-[24px]">{t(c.more)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Alerts() {
  const t = useT();
  const sp = useSp();
  return (
    <section className="pb-[60px] pt-[60px] md:pt-[120px]">
      <div className="mx-auto max-w-[1200px] px-3">
        <div className="relative overflow-hidden bg-[#6364db] text-white">
          <svg className="bubble" viewBox="0 0 400 380" fill="none" stroke="#ffffff" strokeOpacity=".12" strokeWidth="12" aria-hidden="true"><path d="M60 40h280a30 30 0 0 1 30 30v190a30 30 0 0 1-30 30H190l-90 70 10-70H60a30 30 0 0 1-30-30V70a30 30 0 0 1 30-30z" /></svg>
          <div className="relative px-6 pt-[50px] text-center md:px-[100px] md:pt-[70px]">
            <span className="font-display text-[16px] leading-[26px]">{t("示例提醒")}</span>
            <h3 className="font-display mx-auto mt-1 max-w-[760px] text-[36px] font-bold leading-[40px] tracking-[-2.4px] md:text-[60px] md:leading-[60px]"><span className="relative inline-block">{t("打开@alert")}<Squiggle color="#ffffff" /></span>{sp}{t("的那一刻，你就知道")}</h3>
            <div className="relative mt-[40px] text-left">
              {ALERTS.map((a, i) => (
                <div key={a.name} className={`t-slide ${i === 0 ? "is-on" : ""}`}>
                  <div className="flex flex-col gap-5 md:flex-row md:items-center md:gap-0">
                    <div className="whitespace-nowrap md:w-[284px] md:shrink-0">
                      <img src={U(a.img, 200)} alt={a.name} className="mr-[14px] inline-block size-[70px] rounded-full object-cover align-middle" loading="lazy" />
                      <div className="inline-block align-middle"><h3 className="text-[20px] font-bold leading-[24px]">{a.name}</h3><span className="font-display text-[12px] uppercase leading-[26px]">{a.city}</span></div>
                    </div>
                    <p className="border-white/10 text-[20px] font-light leading-[28px] md:border-l md:py-[17px] md:pl-[49px]">{t(a.text)}</p>
                  </div>
                </div>
              ))}
            </div>
            <div id="t-dots" className="mt-[24px] flex gap-3 pb-[50px] md:ml-[333px]">
              {ALERTS.map((a, i) => <button key={a.name} type="button" className={`dot dot-w ${i === 0 ? "is-on" : ""}`} aria-label={t("查看第 {n} 条提醒", { n: i + 1 })}></button>)}
            </div>
          </div>
          <div className="relative flex flex-wrap items-center gap-8 border-t border-white/10 px-6 py-[40px] md:gap-[60px] md:px-[100px]">
            <h3 className="text-[16px] font-bold leading-[19.2px]">{t("能发到：")}</h3>
            {CHANNELS.map((c) => <span key={c} className="font-display text-[20px] font-bold text-white/50">{t(c)}</span>)}
          </div>
        </div>
      </div>
    </section>
  );
}

function Guides() {
  const t = useT();
  const sp = useSp();
  return (
    <div className="pb-[30px]">
      <div className="mx-auto max-w-[1200px] px-3">
        <h3 className={`${H2} mx-auto max-w-[580px] text-center text-[#03041c]`}>{t("上手前先看看")}{sp}<Pink>{t("指南")}</Pink></h3>
        <div className="mt-[60px] flex flex-wrap gap-6">
          {GUIDES.map((g) => (
            <div key={g.title} className="reveal flex w-full flex-col gap-5 bg-white p-5 md:w-[calc(50%-12px)] md:flex-row">
              <img src={U(g.img, 600)} alt={t(g.title)} className="h-[172px] w-full object-cover md:w-[213px] md:shrink-0" loading="lazy" />
              <div>
                <span className="font-display block text-[12px] font-medium uppercase leading-[26px] text-[#525258]">{t(g.cat)}</span>
                <h3 className="font-display mt-[12px] text-[22px] font-bold leading-[25.3px] text-[#03041c]"><Link href={SIGNUP} className="transition-colors duration-300 hover:text-[#f50963]">{t(g.title)}</Link></h3>
                <span className="mt-[12px] block text-[14px] leading-[26px] text-[#525258]">{t(g.who)}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Footer() {
  const t = useT();
  return (
    <div className="bg-[#1d1d4d] pt-[93px] text-white">
      <footer className="mx-auto max-w-[1200px] px-3 pb-[67px]">
        <div className="foot-grid grid gap-10 md:gap-0">
          <div>
            <Logo id="wd-f" />
            <p className="mt-[24px] max-w-[261px] text-[16px] font-medium leading-[26px] text-[#bdbdc6]">{t("外贸方案和部门汇报：一句话生成，一个链接发出。")}</p>
            <Link href={SIGNUP} className="mt-[12px] block text-[20px] font-medium leading-[26px]">{t("免费开始")}</Link>
            <Link href={LOGIN} className="mt-[6px] block text-[16px] leading-[16px] text-[#b0b0b8]">{t("已有账号？登录")}</Link>
          </div>
          {FOOT.map((c) => (
            <div key={c.title}>
              <h3 className="font-display text-[24px] font-bold leading-[28.8px]">{t(c.title)}</h3>
              <ul className="mt-[20px] flex flex-col gap-[17px] text-[16px] leading-[16px] text-[#b0b0b8]">
                {c.links.map((l) => <li key={l.label}><A href={l.href} className="transition-colors duration-300 hover:text-white"><i className="not-italic">• </i>{t(l.label)}</A></li>)}
              </ul>
            </div>
          ))}
          <div>
            <h3 className="font-display text-[24px] font-bold leading-[28.8px]">{t("开源")}</h3>
            <div className="mt-[20px] flex flex-col items-start gap-2 text-[14px] font-medium leading-[26px] text-[#b0b0b8]"><span className="border border-white/20 px-4">{t("WebDeck 格式")}</span><span className="border border-white/20 px-4">{t("MIT 协议")}</span></div>
            <p className="mt-[20px] w-[206px] bg-white p-[10px] text-[14px] font-medium leading-[26px] text-[#525258]">{t("每份方案都是一个 HTML 文件，随时可以带走。")}</p>
          </div>
        </div>
      </footer>
      <div className="border-t border-white/10">
        <div className="mx-auto flex max-w-[1200px] flex-col justify-between gap-2 px-3 py-[20px] text-[14px] text-[#b0b0b8] md:flex-row">
          <span>© 2026 WebDeck.{" "}<span>{t("保留所有权利。")}</span></span>
          <span>{t("方案阅读页不设第三方 Cookie。")}</span>
        </div>
      </div>
    </div>
  );
}
