"use client";
import "./landing.css";
import { useEffect, type ReactNode } from "react";
import { useLang, useT } from "@/components/i18n";
import { SiteLink as Link } from "@/components/site-link";
import type { GuideCard } from "@/lib/guides";
import { FAQ, HERO, SERVICES } from "@/lib/landing-text";
import { DotHands } from "./dot-hands";

const SIGNUP = "/login?mode=register";
const LOGIN = "/login";
const WORKSPACE = "/home";
const U = (id: string, w: number) => `https://images.unsplash.com/photo-${id}?w=${w}&q=80&auto=format&fit=crop`;

const NAV = [
  { label: "功能", href: "#services" },
  { label: "流程", href: "#steps" },
  { label: "角色@nav", href: "#roles" },
  { label: "问答", href: "#faq" },
  { label: "示例", href: "#cases" },
];

const FACTS = [
  { label: "手机 3 秒打开", icon: "M1 5q4.5-3 9 0t9 0v3q-4.5 3-9 0t-9 0zm0 7q4.5-3 9 0t9 0v3q-4.5 3-9 0t-9 0z" },
  { label: "60 秒打开提醒", icon: "M10 1a9 9 0 110 18 9 9 0 010-18zm0 3a6 6 0 100 12 6 6 0 000-12zm0 3a3 3 0 110 6 3 3 0 010-6z" },
  { label: "一键导出 PDF", icon: "M1 17L7 6l3 5 3-7 6 13z" },
  { label: "无第三方 Cookie", icon: "M10 1l9 4-9 4-9-4zm-9 8l9 4 9-4v3l-9 4-9-4zm0 5l9 4 9-4v2l-9 4-9-4z" },
];

const ABOUT_POINTS = [
  "你登录账号后制作和发布，买家在浏览器里打开链接，不用下载附件",
  "价格变了，改完点“发布更新”，不用再发一遍",
  "Excel 里有成本、毛利这类列时，AI 动笔前会先问你带不带",
];

const STATS = [
  { label: "手机打开", value: "3 秒", detail: "浏览器直接看，不装应用" },
  { label: "首次打开提醒", value: "60 秒", detail: "发到邮件、企业微信或钉钉群" },
  { label: "要下载的附件", value: "0", detail: "在浏览器里打开链接" },
];

const SERVICE_POINTS: Record<string, string[]> = {
  "知识库": [
    "PDF、Excel、CSV、PPT、Word，单个不超过 50 MB",
    "每个字段都标着出自哪个文件、哪一页",
    "表格里的成本、毛利列不收进卡片",
  ],
  "AI 写方案": [
    "一次放 10 个文件，图片也行",
    "点中一页，说一句话，只改这一页",
    "改坏了，能退回之前任何一版",
  ],
  "链接发布": [
    "可以要求对方留邮箱才能查看",
    "改完再发布，链接不变",
    "幻灯片支持 9 种语言，共用一个链接",
  ],
  "打开提醒": [
    "提醒发到邮件、企业微信或钉钉群",
    "同一台设备第几次打开，也有记录",
    "你和同事自己打开，不计入",
  ],
};

const ICONS: ReactNode[] = [
  <><path d="M4 18 18 4" /><path d="M6 6h6v6" /></>,
  <><circle cx="9" cy="8" r="4" /><path d="M2 21a7 7 0 0 1 14 0" /></>,
  <><rect x="3" y="4" width="7" height="7" /><rect x="14" y="13" width="7" height="7" /><path d="M10 7h4a3 3 0 0 1 3 3v3" /></>,
  <><path d="M3 12a9 9 0 0 1 15-6.7L21 8" /><path d="M21 3v5h-5" /><path d="M21 12a9 9 0 0 1-15 6.7L3 16" /><path d="M3 21v-5h5" /></>,
];

const STEPS = [
  { title: "附上目录和报价单", detail: "Word、Excel、PPT、PDF 和图片，一次最多 10 个", who: "业务员", time: "拖进输入框就行" },
  { title: "一句话生成方案", detail: "写清给谁、什么产品、价格、起订量和交期，没定的也说", who: "AI", time: "约 1 分钟" },
  { title: "挑一个风格", detail: "先选一个，之后也能换", who: "业务员", time: "约 1 分钟" },
  { title: "发出链接或二维码", detail: "发到 WhatsApp、发邮件，或把二维码贴在展会样品上", who: "业务员", time: "3 秒" },
  { title: "客户打开时收到提醒", detail: "看对方在哪一页停得久，排出先联系谁", who: "销售主管", time: "60 秒内" },
];

const ROLES = [
  { img: "1506863530036-1efeddceb993", role: "业务员", task: "写方案、发链接", detail: "同一份方案发给多位买家，看谁打开了" },
  { img: "1581841064838-a470c740e8ee", role: "销售主管", task: "看谁打开了方案", detail: "先联系反复打开、在报价页停得久的" },
  { img: "1714462396046-29272a3cb549", role: "老板", task: "看团队看板", detail: "本周发出几份、几份被打开、几份没动静" },
  { img: "1684598273404-2d94d7a7ce2f", role: "部门负责人", task: "写月度汇报", detail: "每个数字都查得到出自哪张表的哪一格" },
  { img: "1532171875345-9712d9d4f65a", role: "管理员", task: "管部门和权限", detail: "按部门设置谁能看、谁能改" },
  { img: "1603775020644-eb8decd79994", role: "海外买家", task: "在手机上打开链接", detail: "在浏览器里看，不用下载附件" },
];

const CASE_NOTES: Record<string, string> = {
  "one-proposal-many-buyers": "展会上拿到二十张名片，一份方案、一个链接就够。",
  "quarterly-sales-report": "材料是三张月度销售表和十二份周报。",
  "german-version": "数字、单位和链接在翻译时不会被改动。",
};

const GUIDE_LINES: Record<string, string> = {
  "knowledge-base": "上传、核对、点通过，AI 就能引用",
  "one-sentence": "不用写得长，把事实说全就行",
  "monthly-report": "表格和周报交给 AI，你核对数字、补上原因",
  "who-to-follow-up": "用打开次数和每页停留，排出先后",
};

const ALERTS = [
  { img: "1532170579297-281918c8ae72", name: "Lukas Müller", city: "Berlin", text: "Müller 首次打开了你的幻灯片。德国 · Berlin，手机，来自 WhatsApp。" },
  { img: "1654765437547-6b572f52ee1a", name: "Sofía Ruiz", city: "Madrid", text: "Sofía 再次打开了你的幻灯片。这是该设备第 3 次打开。" },
  { img: "1612242879330-cd06b2696e56", name: "Omar Haddad", city: "Dubai", text: "Omar 首次打开了你的幻灯片。点进去能看到每一页停了多久。" },
  { img: "1606143412458-acc5f86de897", name: "Emma Clarke", city: "London", text: "企业微信已通知业务员 Lin Wei：Emma 刚刚打开了方案。" },
];
const CHANNELS = ["WhatsApp", "邮件@channel", "微信", "二维码", "PDF"];

const FOOT = [
  { title: "产品", links: NAV },
  { title: "账号", links: [{ label: "登录", href: LOGIN }, { label: "注册", href: SIGNUP }], signedIn: [{ label: "进入工作台", href: WORKSPACE }] },
];

export function Landing({ guides, signedIn }: { guides: GuideCard[]; signedIn: boolean }) {
  useEffect(initPage, []);
  return (
    <main className="landing relative min-h-screen bg-(--bg) font-sans text-(--ink)">
      <Hero signedIn={signedIn} />
      <About signedIn={signedIn} />
      <Stats />
      <Services />
      <Steps />
      <Roles />
      <Faq />
      <Cases cards={guides.filter((g) => g.kind === "example")} />
      <Alerts />
      <Guides cards={guides.filter((g) => g.kind === "guide")} />
      <Footer signedIn={signedIn} />
    </main>
  );
}

/** Drives the accordion, dots, reveal and sticky bar; every listener is torn down on unmount. */
function initPage() {
  const ac = new AbortController();
  const on = { signal: ac.signal };
  const $$ = <E extends Element = HTMLElement>(s: string, r: ParentNode = document) => Array.from(r.querySelectorAll<E>(s) as NodeListOf<E>);
  const $ = <E extends Element = HTMLElement>(s: string) => document.querySelector<E>(s);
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
  return () => { ac.abort(); io.disconnect(); };
}

/** The ink fragment of a two-tone `.h2`; the rest of the heading is grey. */
function Em({ children }: { children: ReactNode }) {
  return <span className="em">{children}</span>;
}

/** Chinese runs on without spaces between heading fragments; English needs them. */
function useSp() {
  return useLang().lang === "en" ? " " : "";
}

function Arrow({ size = 16 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14" /><path d="m12 5 7 7-7 7" /></svg>;
}

function Chevron() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>;
}

function A({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  return href.startsWith("/") ? <Link href={href} className={className}>{children}</Link> : <a href={href} className={className}>{children}</a>;
}

/** A button for getting in: signing in or up, and for someone signed in the way to their projects. */
function Enter({ signedIn, href, label, className }: { signedIn: boolean; href: string; label: string; className?: string }) {
  const t = useT();
  return <Link href={signedIn ? WORKSPACE : href} className={className}>{t(signedIn ? "进入工作台" : label)}</Link>;
}

function Logo() {
  const t = useT();
  return (
    <a href="#" aria-label={t("Allpage 首页")} className="block whitespace-nowrap">
      <svg width="36" height="42" viewBox="0 0 36 42" fill="currentColor" className="mr-2 inline-block align-middle" aria-hidden="true">
        <rect x="10" y="4" width="24" height="18" opacity=".45" />
        <rect x="2" y="14" width="26" height="22" />
      </svg>
      <span className="title align-middle text-[28px] leading-[28px]">Allpage.</span>
    </a>
  );
}

function LangSwitch() {
  const t = useT();
  const { lang, setLang } = useLang();
  return (
    <div className="hero-lang" role="group" aria-label={t("语言@nav")}>
      <button type="button" aria-pressed={lang === "en"} onClick={() => setLang("en")}>EN</button>
      <button type="button" aria-pressed={lang === "zh"} onClick={() => setLang("zh")}>中文</button>
    </div>
  );
}

function Hero({ signedIn }: { signedIn: boolean }) {
  const t = useT();
  return (
    <section id="hero" className="hero">
      <DotHands className="hero-dots" />
      <nav id="nav-bar" className="hero-nav">
        <a href="#" className="hero-brand" aria-label={t("Allpage 首页")}>
          <svg width="16" height="18" viewBox="0 0 16 18" fill="currentColor" aria-hidden="true"><rect x="5" y="2" width="11" height="8" opacity=".45" /><rect x="0" y="6" width="12" height="10" /></svg>
          Allpage
        </a>
        {NAV.map((l) => <A key={l.label} href={l.href} className="hero-link">{t(l.label)}</A>)}
        <LangSwitch />
        <Enter signedIn={signedIn} href={LOGIN} label="登录" className="hero-signin" />
      </nav>
      <div className="hero-copy">
        <h1><span>{t("一句话生成，")}</span>{t("一个链接发出。")}</h1>
        <p>{t(HERO)}</p>
        <div className="hero-cta"><Enter signedIn={signedIn} href={SIGNUP} label="免费开始" /></div>
        <p className="hero-note">{t("用自己的 AI 写、发布链接，都免费")}</p>
      </div>
      <div className="hero-facts" role="list" aria-label={t("产品特点")}>
        {FACTS.map((f) => (
          <span key={f.label} role="listitem"><svg width="17" height="17" viewBox="0 0 20 20" fill="currentColor" fillRule="evenodd" aria-hidden="true"><path d={f.icon} /></svg>{t(f.label)}</span>
        ))}
      </div>
    </section>
  );
}

function About({ signedIn }: { signedIn: boolean }) {
  const t = useT();
  const sp = useSp();
  return (
    <section className="py-[120px]">
      <div className="mx-auto flex max-w-[1200px] flex-col gap-10 px-3 md:flex-row md:gap-0">
        <div className="reveal relative md:w-[600px]">
          <h3 className="expert absolute left-[-34px] top-[40px] hidden text-[100px] font-medium uppercase leading-[120px] md:block">{t("链接")}</h3>
          <img src={U("1590649849991-e9af438ea77d", 900)} alt={t("有人在电脑前看方案")} className="relative ml-0 aspect-[0.74] w-full rounded-[14px] object-cover md:ml-[70px] md:w-[406px]" />
          <div className="card absolute bottom-0 right-0 w-[170px] px-[31px] pb-[12px] pt-[15px] shadow-[0_30px_50px_rgba(0,0,0,0.08)] md:bottom-[30px] md:right-[20px]">
            <h4 className="text-[80px] font-medium leading-[80px] tracking-[-0.04em]">60</h4>
            <p className="title text-[20px] leading-[26px]">{t("秒内收到首次打开提醒")}</p>
          </div>
        </div>
        <div className="reveal md:w-[576px]">
          <span className="label leading-[26px]"><i className="not-italic">• </i>{t("为什么做 Allpage")}</span>
          <h3 className="h2 mt-2">{t("把 PPT 附件")}<br />{t("换成")}{sp}<Em>{t("一个链接")}</Em></h3>
          <p className="mt-[30px] max-w-[481px] text-[16px] leading-[24px] text-(--sub)">{t("30MB 的 PPT 在 WhatsApp 里打不开，发出去就没了下文。Allpage 把方案和汇报做成网页：手机三秒打开，改完重新发布，原来的链接就是新的，每一页谁看了、看了多久都有记录。")}</p>
          <ul className="mt-5 max-w-[481px] list-disc space-y-2 pl-5 text-[14px] leading-[22px] text-(--sub)">
            {ABOUT_POINTS.map((point) => <li key={point}>{t(point)}</li>)}
          </ul>
          <div className="mt-[30px] flex flex-wrap items-center gap-3">
            <span className="size-10 rounded-full bg-(--ink)"></span>
            <h3 className="text-[16px] leading-[19.2px] text-(--sub)">{t("你好，我们是")}{sp}<span className="font-semibold text-(--ink)">{t("Allpage 团队。")}</span></h3>
            <span className="label rounded-full border border-(--line) px-4 leading-[26px]">{t("来自做外贸独立站的团队")}</span>
          </div>
          <Enter signedIn={signedIn} href={SIGNUP} label="免费开始" className="btn mt-10" />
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
        <div className="on-ink reveal rounded-[14px] py-10">
          <div className="flex flex-wrap gap-y-6 px-10 md:gap-y-0">
            {STATS.map((s) => (
              <div key={s.label} className="w-full text-center md:w-1/3">
                <p className="label leading-[26px]">{t(s.label)}</p>
                <h3 className="title text-[50px] uppercase leading-[60px]">{t(s.value)}</h3>
                <p className="mt-2 text-[14px] leading-[20px] text-(--on-sub)">{t(s.detail)}</p>
              </div>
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
          <h3 className="h2 w-full max-w-[680px]">{t("方案和汇报，")}<br />{t("在这里")}{sp}<Em>{t("一次做完")}</Em>{t("。")}</h3>
          <div className="w-full md:w-auto"><a href="#steps" className="btn btn-line">{t("看看怎么用")}<Arrow /></a></div>
        </div>
        <div className="mt-[40px] flex flex-wrap gap-6">
          {SERVICES.map((s, i) => (
            <div key={s.title} className={`card reveal d${i} flex w-full flex-col pb-[40px] pl-[30px] pr-[25px] pt-[40px] md:w-[calc(25%-18px)]`}>
              <svg width="40" height="40" viewBox="0 0 24 24" className="fill-(--line)" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONS[i]}</svg>
              <h3 className="title mt-[24px] text-[24px] leading-[28.8px]"><Link href={SIGNUP}>{t(s.title)}</Link></h3>
              <p className="mt-[12px] text-[16px] leading-[22.4px] text-(--sub)">{t(s.body)}</p>
              <ul className="mb-[30px] mt-4 list-disc space-y-1.5 pl-4 text-[13.5px] leading-[20px] text-(--sub)">
                {(SERVICE_POINTS[s.title] ?? []).map((point) => <li key={point}>{t(point)}</li>)}
              </ul>
              <Link href={SIGNUP} className="btn btn-line mt-auto self-start">{t("试一试")}<Chevron /></Link>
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
    <section id="steps" className="mt-[90px] scroll-mt-[58px] bg-(--band) pb-[125px] pt-[100px]">
      <div className="mx-auto max-w-[1200px] px-3">
        <h3 className="h2 max-w-[880px]">{t("从资料到")}{sp}<Em>{t("成交")}</Em><br />{t("只要五步。")}</h3>
        <div className="mt-[60px] flex flex-col gap-[10px]">
          {STEPS.map((s) => (
            <div key={s.title} className="card reveal flex flex-wrap items-center justify-between gap-y-3 px-5 py-[13px] md:px-10">
              <div className="w-full md:w-[400px]">
                <h3 className="title text-[20px] leading-[24px]"><Link href={SIGNUP}>{t(s.title)}</Link></h3>
                <p className="mt-1 text-[13.5px] leading-[20px] text-(--sub)">{t(s.detail)}</p>
              </div>
              <span className="flex w-full items-center gap-2 text-[14px] font-medium leading-[26px] text-(--sub) md:w-[180px]"><i className="size-6 rounded-full bg-(--line)"></i>{t(s.who)}</span>
              <span className="w-full text-[14px] font-medium leading-[26px] text-(--sub) md:w-[200px]">{t(s.time)}</span>
              <Link href={SIGNUP} className="btn btn-line w-full md:w-[140px]">{t("去试试")}<Chevron /></Link>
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
          <h3 className="h2">{t("一个工作台，")}{sp}<Em>{t("每个角色")}</Em><br />{t("都用得上")}</h3>
          <div className="w-full md:w-auto"><Link href={SIGNUP} className="btn btn-line">{t("注册试用")}<Arrow /></Link></div>
        </div>
        <div className="mt-[60px] overflow-hidden">
          <div id="team-track" className="flex gap-6 transition-transform duration-500">
            {ROLES.map((r) => (
              <div key={r.role} className="w-[276px] shrink-0">
                <img src={U(r.img, 700)} alt={t(r.role)} className="h-[320px] w-full rounded-[14px] object-cover" loading="lazy" />
                <h3 className="title mt-[19px] text-[20px] leading-[22px]">{t(r.role)}</h3>
                <span className="label mt-2 block leading-[12px]">{t(r.task)}</span>
                <p className="mt-2 text-[13.5px] leading-[20px] text-(--sub)">{t(r.detail)}</p>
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
        <h3 className="faq-side reveal hidden w-[300px] shrink-0 text-[200px] font-medium uppercase leading-[240px] md:block">{t("问答")}</h3>
        <div className="w-full md:w-[876px]">
          {FAQ.map((f, i) => (
            <div key={f.q} className={`faq-item reveal border-b border-(--line) ${i === 0 ? "is-open" : ""}`}>
              <h2>
                <button type="button" className="faq-btn title flex w-full items-center justify-between py-[25px] text-left text-[20px] leading-[31.2px] md:text-[24px]" aria-expanded={i === 0}>
                  <span><i className="not-italic">• </i>{t(f.q)}</span><span className="faq-sign" aria-hidden="true"></span>
                </button>
              </h2>
              <div className="faq-a"><p className="pb-[34px] pl-[25px] pr-[30px] text-[16px] leading-[26px] text-(--sub)">{t(f.a)}</p></div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Cases({ cards }: { cards: GuideCard[] }) {
  const t = useT();
  const sp = useSp();
  return (
    <div id="cases" className="on-ink scroll-mt-[58px] pb-[80px] pt-[120px]">
      <div className="mx-auto max-w-[1200px] px-3">
        <h3 className="h2 max-w-[780px]">{t("三个")}{sp}<Em>{t("示例")}</Em>{sp}{t("，照着做一遍")}</h3>
        <div className="mt-[60px] flex flex-col gap-[10px] md:flex-row">
          {cards.map((c) => (
            <Link key={c.slug} href={`/guides/${c.slug}`} className="work-card reveal relative h-[650px] block w-full overflow-hidden rounded-[14px] md:w-auto md:flex-1">
              <img src={U(c.img, 900)} alt="" className="absolute inset-0 h-full w-full object-cover" loading="lazy" />
              <span className="absolute inset-0 bg-black/40"></span>
              <div className="relative px-[40px] pt-[44px]">
                <span className="label block leading-[26px]"><i className="not-italic">• </i>{c.tag}</span>
                <h3 className="title mt-1 text-[28px] leading-[33.6px]">{c.title}</h3>
              </div>
              <span className="work-more absolute inset-x-[40px] bottom-[20px] text-[16px] leading-[24px]">
                {c.note}{CASE_NOTES[c.slug] ? `${sp}${t(CASE_NOTES[c.slug])}` : ""}
              </span>
            </Link>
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
        <div className="on-ink relative overflow-hidden rounded-[14px]">
          <svg className="bubble" viewBox="0 0 400 380" fill="none" stroke="#ffffff" strokeOpacity=".08" strokeWidth="12" aria-hidden="true"><path d="M60 40h280a30 30 0 0 1 30 30v190a30 30 0 0 1-30 30H190l-90 70 10-70H60a30 30 0 0 1-30-30V70a30 30 0 0 1 30-30z" /></svg>
          <div className="relative px-6 pt-[50px] text-center md:px-[100px] md:pt-[70px]">
            <span className="label leading-[26px]">{t("示例提醒")}</span>
            <h3 className="h2 mx-auto mt-2 max-w-[760px]"><Em>{t("打开@alert")}</Em>{sp}{t("的那一刻，你就知道")}</h3>
            <div className="relative mt-[40px] text-left">
              {ALERTS.map((a, i) => (
                <div key={a.name} className={`t-slide ${i === 0 ? "is-on" : ""}`}>
                  <div className="flex flex-col gap-5 md:flex-row md:items-center md:gap-0">
                    <div className="whitespace-nowrap md:w-[284px] md:shrink-0">
                      <img src={U(a.img, 200)} alt={a.name} className="mr-[14px] inline-block size-[70px] rounded-full object-cover align-middle" loading="lazy" />
                      <div className="inline-block align-middle"><h3 className="title text-[20px] leading-[24px]">{a.name}</h3><span className="label leading-[26px]">{a.city}</span></div>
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
            <h3 className="text-[16px] font-medium leading-[19.2px]">{t("能发到：")}</h3>
            {CHANNELS.map((c) => <span key={c} className="title text-[20px] text-(--on-sub)">{t(c)}</span>)}
          </div>
        </div>
      </div>
    </section>
  );
}

function Guides({ cards }: { cards: GuideCard[] }) {
  const t = useT();
  const sp = useSp();
  return (
    <div className="pb-[30px]">
      <div className="mx-auto max-w-[1200px] px-3">
        <h3 className="h2 mx-auto max-w-[580px] text-center">{t("上手前先看看")}{sp}<Em>{t("指南")}</Em></h3>
        <div className="mt-[60px] flex flex-wrap gap-6">
          {cards.map((g) => (
            <div key={g.slug} className="card reveal relative flex w-full flex-col gap-5 p-5 md:w-[calc(50%-12px)] md:flex-row">
              <img src={U(g.img, 600)} alt="" className="h-[172px] w-full rounded-[8px] object-cover md:w-[213px] md:shrink-0" loading="lazy" />
              <div>
                <span className="label block leading-[26px]">{g.tag}</span>
                <h3 className="title mt-[12px] text-[22px] leading-[27px]"><Link href={`/guides/${g.slug}`} className="after:absolute after:inset-0">{g.title}</Link></h3>
                {GUIDE_LINES[g.slug] && <p className="mt-2 text-[14px] leading-[22px] text-(--sub)">{t(GUIDE_LINES[g.slug])}</p>}
                <span className="mt-[12px] block text-[14px] leading-[26px] text-(--sub)">{g.note}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Footer({ signedIn }: { signedIn: boolean }) {
  const t = useT();
  return (
    <div className="on-ink pt-[93px]">
      <footer className="mx-auto max-w-[1200px] px-3 pb-[67px]">
        <div className="foot-grid grid gap-10 md:gap-0">
          <div>
            <Logo />
            <p className="mt-[24px] max-w-[261px] text-[16px] leading-[26px] text-(--on-sub)">{t("外贸方案和部门汇报：一句话生成，一个链接发出。")}</p>
            {!signedIn && <>
              <Link href={SIGNUP} className="mt-[12px] block text-[20px] font-medium leading-[26px]">{t("免费开始")}</Link>
              <Link href={LOGIN} className="mt-[6px] block text-[16px] leading-[16px] text-(--on-sub) transition-colors duration-300 hover:text-white">{t("已有账号？登录")}</Link>
            </>}
          </div>
          {FOOT.map((c) => (
            <div key={c.title}>
              <h3 className="title text-[20px] leading-[28.8px]">{t(c.title)}</h3>
              <ul className="mt-[20px] flex flex-col gap-[17px] text-[16px] leading-[16px] text-(--on-sub)">
                {((signedIn && c.signedIn) || c.links).map((l) => <li key={l.label}><A href={l.href} className="transition-colors duration-300 hover:text-white"><i className="not-italic">• </i>{t(l.label)}</A></li>)}
              </ul>
            </div>
          ))}
          <div>
            <h3 className="title text-[20px] leading-[28.8px]">{t("Allpage 格式")}</h3>
            <p className="mt-[20px] w-[206px] rounded-[14px] bg-white px-[14px] py-[10px] text-[14px] leading-[24px] text-(--sub)">{t("每份方案都是一个 HTML 文件，随时可以带走。")}</p>
          </div>
        </div>
      </footer>
      <div className="border-t border-white/10">
        <div className="mx-auto flex max-w-[1200px] flex-col justify-between gap-2 px-3 py-[20px] text-[14px] text-(--on-sub) md:flex-row">
          <span>© 2026 Allpage.{" "}<span>{t("保留所有权利。")}</span></span>
          <span>{t("方案阅读页不设第三方 Cookie。")}</span>
        </div>
      </div>
    </div>
  );
}
