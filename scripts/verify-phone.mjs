#!/usr/bin/env node
// Checks that small tables and charts show whole on a phone, that wide ones still scroll inside the page, and that short
// sections stay compact yet count as read. Builds one deck per theme and language and opens it at four widths.
//   CHROMIUM_PATH=/path/to/chrome node scripts/verify-phone.mjs [--out dir] [--shots-only] [slug ...]
// --shots-only saves the screenshots without the checks, for a "before" run from an older checkout.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const oi = args.indexOf("--out");
const out = resolve(oi >= 0 ? args.splice(oi, 2)[1] : join(tmpdir(), "webdeck-verify-phone"));
const si = args.indexOf("--shots-only");
const shotsOnly = si >= 0 && !!args.splice(si, 1);
const slugs = args.length ? args : ["vault", "biennale-yellow", "emerald-editorial"];
mkdirSync(out, { recursive: true });
execFileSync("node", [join(root, "packages/deck/scripts/gen-runtime.mjs")]);

const values = {};
const chart = (key, type, categories, series, unit) => ({
  key, type, title: key, categories,
  series: series.map(([name, nums]) => ({ name, valueKeys: nums.map((value, i) => { const k = `${key}_${name}_${i}`; values[k] = { key: k, label: k, value, unit, source: null, edited: null }; return k; }) })),
});
values.hot = { key: "hot", label: "hot", value: 12, unit: "", source: null, edited: null };
values.longspec = { key: "longspec", label: "longspec", value: "双层304不锈钢真空保温内胆，支持激光刻字定制与独立彩盒包装", unit: "", source: null, edited: null };
values.unitprice = { key: "unitprice", label: "unitprice", value: "4,850", unit: "元", source: null, edited: null };
const table = (head, rows) => [head, head.map(() => "---"), ...rows].map((r) => `| ${r.join(" | ")} |`).join("\n");

const DECKS = {
  en: {
    charts: {
      bar4: chart("bar4", "bar", ["Germany", "France", "Netherlands", "Other markets"], [["Share", [40, 25, 20, 15]]], "%"),
      bar8: chart("bar8", "bar", ["Germany", "France", "Netherlands", "Belgium", "Austria", "Switzerland", "Denmark", "Sweden"], [["Pieces", [32000, 20000, 16000, 12000, 9000, 7000, 5000, 3000]]], "pcs"),
      line: chart("line", "line", ["2021", "2022", "2023", "2024", "2025"], [["Trail500", [21000, 34000, 42000, 61000, 80000]], ["Office350", [12000, 15000, 24000, 30000, 41000]]], "pcs"),
    },
    slides: [
      ["cover", "<!-- .class: cover -->\n# Thermos flasks for the European market\n\nWarmTrail Trading"],
      ["short", "## Delivery\n\nFOB Ningbo, 30 days after the deposit."],
      ["bar4", "## 2025 export market share\n\n{{chart:bar4}}"],
      ["bar8", "## Pieces by country\n\n{{chart:bar8}}"],
      ["line", "## Five years of growth\n\n{{chart:line}}"],
      ["cols2", `## Terms\n\n${table(["Item", "What we offer"], [["Payment", "30% deposit by T/T, the balance of 70% against a copy of the bill of lading"], ["Sample", "USD 45.00 per set, ready in 7 days"], ["Model", "WT-500-B and WT-350-C"]])}`],
      ["cols3", `## Double-wall vacuum flask specifications\n\n${table(["Specification", "Trail500", "Office350"], [["Construction", "Double-wall vacuum", "Double-wall vacuum"], ["Capacity", "500 ml", "350 ml"], ["Inner wall", "304 stainless steel", "304 stainless steel"], ["Outer wall", "201 stainless steel", "304 stainless steel"], ["Lid and seal", "PP lid, silicone seal ring", "PP lid"], ["Colors", "Black, White", "Blue, Grey"], ["Heat retention", "{{v:hot}} hours at 95 °C, tested at 20 °C", "8 hours"], ["Cold retention", "24 hours", "16 hours"]])}`],
      ["cols4", `## FOB Ningbo pricing and MOQ\n\n${table(["Model", "MOQ per color", "FOB Ningbo", "Custom logo"], [["Trail500", "1,000 pcs", "USD 4.20", "To confirm"], ["Office350", "2,000 pcs", "USD 3.60", "To confirm"]])}`],
      ["cols6", `## Packing\n\n${table(["Model", "Carton size", "Pieces per carton", "Gross weight", "Net weight", "20GP load"], [["WT-500-B", "52 × 36 × 28 cm", "24 pcs", "12.5 kg", "11.0 kg", "12,960 pcs"], ["WT-350-C", "46 × 32 × 24 cm", "24 pcs", "9.8 kg", "8.6 kg", "18,240 pcs"]])}`],
      ["rows30", `## Price list\n\n${table(["Model", "MOQ", "Price"], Array.from({ length: 30 }, (_, i) => [`WT-${300 + i * 10}-A`, `${i + 1},000 pcs`, `USD ${(3 + i / 10).toFixed(2)}`]))}`],
      ["split", "<!-- .class: split -->\n## Pieces by country\n\n### Why\n\nGermany orders the most.\n\n### Pieces\n\n{{chart:bar8}}"],
      ["quote", "<!-- .class: center -->\n> Samples ship in 7 days."],
      ["end", "## Contact\n\nWrite to us for a sample."],
    ],
  },
  ar: {
    charts: {
      bar4: chart("bar4ar", "bar", ["ألمانيا", "فرنسا", "هولندا", "أسواق أخرى"], [["الحصة", [40, 25, 20, 15]], ["السابقة", [35, 28, 22, 15]]], "%"),
      line: chart("linear", "line", ["2022", "2023", "2024", "2025"], [["القطع", [34000, 42000, 61000, 80000]], ["الطلبات", [15000, 24000, 30000, 41000]]], ""),
    },
    slides: [
      ["cover", "<!-- .class: cover -->\n# قوارير حافظة للحرارة\n\nWarmTrail"],
      ["short", "## التسليم\n\nخلال 30 يوما بعد الدفعة."],
      ["bar4", "## حصة الأسواق\n\n{{chart:bar4}}"],
      ["line", "## النمو\n\n{{chart:line}}"],
      ["cols3", `## المواصفات\n\n${table(["المواصفة", "Trail500", "Office350"], [["السعة", "500 مل", "350 مل"], ["الجدار الداخلي", "فولاذ مقاوم للصدأ 304", "فولاذ مقاوم للصدأ 304"], ["حفظ الحرارة", "12 ساعة", "8 ساعات"], ["الطراز", "WT-500-B", "WT-350-C"]])}`],
      ["cols6", `## التعبئة\n\n${table(["الطراز", "حجم الكرتون", "القطع في الكرتون", "الوزن الإجمالي", "الوزن الصافي", "حمولة الحاوية"], [["WT-500-B", "52 × 36 × 28 سم", "24 قطعة", "12.5 كغ", "11.0 كغ", "12,960 قطعة"]])}`],
      ["end", "## اتصل بنا\n\nاطلب عينة."],
    ],
  },
  zh: {
    charts: { bar8: chart("bar8zh", "bar", ["1月", "2月", "3月", "4月", "5月", "6月", "7月", "8月"], [["订单", [120, 180, 150, 210, 260, 240, 300, 320]]], "单") },
    slides: [
      ["cover", "<!-- .class: cover -->\n# 保温杯出口方案"],
      ["bar8", "## 每月订单\n\n{{chart:bar8}}"],
      ["cols3", `## 规格对比\n\n${table(["项目", "Trail500", "Office350"], [["容量", "500毫升", "350 毫升"], ["保温时间", "在 95 °C 的热水中保温12小时以上", "8小时"], ["起订量", "每个颜色 1,000 个", "每个颜色 2,000 个"], ["型号", "WT-500-B", "WT-350-C"]])}`],
      ["quote5", `## 报价明细\n\n${table(["项目", "型号", "数量", "单价", "小计"], [["主除尘器", "DC-900", "6台", "4,850元", "29,100元"], ["脉冲阀组", "PV-24", "12套", "1,200元", "14,400元"], ["合计", "", "", "", "171,800元"]])}`],
      ["longcell", `## 长值与长网址\n\n${table(["项目", "规格", "数量", "单价", "小计"], [["定制保温杯", "{{v:longspec}}", "6台", "{{v:unitprice}}", "29,100元"], ["技术文档", "[https://example.com/specs/industrialdustcollector2026pdf](https://example.com/specs/industrialdustcollector2026pdf)", "1套", "1,200元", "1,200元"]])}`],
      ["twohead", "## 两行表头\n\n<table><thead><tr><th>项目</th><th>规格型号</th><th>数量</th><th>单价</th><th>小计</th><th>交货周期</th></tr><tr><th>名称</th><th>编号</th><th>台</th><th>元</th><th>元</th><th>天</th></tr></thead><tbody><tr><td>主除尘器</td><td>DC-900-PRO</td><td>6</td><td>4,850</td><td>29,100</td><td>30</td></tr><tr><td>脉冲阀组</td><td>PV-24-STD</td><td>12</td><td>1,200</td><td>14,400</td><td>15</td></tr></tbody></table>"],
      ["end", "## 联系我们\n\n欢迎索取样品。"],
    ],
  },
};
const WIDTHS = [[360, 740], [390, 844], [768, 1024], [1440, 900]];
const FITS = { en: ["bar4", "line", "cols2", "cols3", "cols4", "cols6", "rows30"], ar: ["bar4", "line", "cols3", "cols6"], zh: ["bar8", "cols3", "quote5", "longcell"] };
const SCROLLS = { en: ["bar8", "split"], ar: [], zh: ["twohead"] };

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const problems = [];
let checked = 0;

async function visit(slug, lang, url, [width, height]) {
  const { slides } = DECKS[lang];
  const phone = width <= 760;
  const at = `${slug} ${lang} ${width}px`;
  const bad = (msg) => problems.push(`${at}: ${msg}`);
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
  page.on("pageerror", (e) => bad(`script error: ${e.message}`));
  await page.goto(url);
  await page.evaluate(() => document.fonts.ready);
  const got = await page.evaluate(async (names) => {
    const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const landed = [];
    for (let n = 1; n <= names.length; n++) { window.webdeck.go(n); await frame(); landed.push(window.webdeck.index); }
    const sections = names.map((name, i) => {
      const f = document.getElementById(`slide-${i + 1}`), box = f.querySelector("table, .wd-chart");
      const svg = [...f.querySelectorAll(".wd-chart svg")].find((g) => g.getClientRects().length);
      const scale = svg && svg.getBoundingClientRect().width / svg.viewBox.baseVal.width;
      const edge = svg && svg.getBoundingClientRect();
      const texts = svg ? [...svg.querySelectorAll("text")].map((t) => ({ s: t.textContent, r: t.getBoundingClientRect() })) : [];
      const clash = [];
      texts.forEach((a, k) => {
        if (a.r.left < edge.left - 1 || a.r.right > edge.right + 1 || a.r.top < edge.top - 1 || a.r.bottom > edge.bottom + 1) clash.push(`"${a.s}" leaves the drawing`);
        texts.slice(k + 1).forEach((b) => { if (Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) > 1 && Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) > 4) clash.push(`"${a.s}" over "${b.s}"`); });
      });
      const broken = [...f.querySelectorAll("td")].flatMap((td) => {
        const text = document.createTreeWalker(td, NodeFilter.SHOW_TEXT), chars = [];
        for (let n; (n = text.nextNode());) for (let k = 0; k < n.length; k++) { const r = document.createRange(); r.setStart(n, k); r.setEnd(n, k + 1); chars.push({ c: n.data[k], y: r.getBoundingClientRect().top }); }
        const all = chars.map((c) => c.c).join("");
        return [...all.matchAll(/\d[\d.,]* ?(?:°C|ml|pcs|hours|days|毫升|小时|个|元|台|套|مل|ساعة)|USD [\d.]+|WT-\d+-[A-Z]/g)].filter((m) => {
          const ys = chars.slice(m.index, m.index + m[0].length).filter((c) => c.c !== " ").map((c) => c.y);
          return Math.max(...ys) - Math.min(...ys) > 8;
        }).map((m) => m[0]);
      });
      const table = f.querySelector("table");
      return {
        name, height: f.getBoundingClientRect().height, hidden: box ? box.scrollWidth - box.clientWidth : 0, clash, broken,
        hint: !!f.querySelector(".wd-swipe"), textPx: svg ? Math.min(...[...svg.querySelectorAll("text")].map((t) => t.getAttribute("font-size") * scale)) : null,
        rows: [...f.querySelectorAll("tr")].filter((r) => r.getClientRects().length && r.querySelector("td")).length, folded: !!f.querySelector(".wd-more"),
        stacked: !!table?.classList.contains("wd-stack"),
        headRows: table ? [...table.querySelectorAll("thead tr")].filter((r) => r.getClientRects().length).length : 0,
      };
    });
    window.scrollTo(0, document.documentElement.scrollHeight);
    await frame();
    return { landed, sections, atEnd: window.webdeck.index, page: document.documentElement.scrollWidth - window.innerWidth };
  }, slides.map(([name]) => name));

  if (!shotsOnly) {
    if (got.page > 0) bad(`the page scrolls sideways by ${got.page}px`);
    got.landed.forEach((n, i) => { if (n !== i + 1) bad(`go(${i + 1}) lands on section ${n}`); });
    if (got.atEnd !== slides.length) bad(`the bottom of the page counts as section ${got.atEnd} of ${slides.length}`);
    for (const s of got.sections) {
      if (s.name === "cover" && s.height < height) bad(`the cover is ${s.height}px high, less than the screen`);
      if (s.name === "rows30" && !(s.folded && s.rows === 10)) bad(`30-row table shows ${s.rows} rows`);
      if (lang === "en" && s.name === "cols3" && (s.folded || s.rows !== 8)) bad(`8-row table shows ${s.rows} rows`);
      if (!phone) continue;
      if (s.name === "twohead" && (s.stacked || s.headRows < 2)) bad(`twohead should not stack and must keep both header rows visible (stacked=${s.stacked}, headRows=${s.headRows})`);
      if (FITS[lang].includes(s.name)) {
        if (s.hidden > 0 || s.hint) bad(`${s.name} hides ${s.hidden}px, hint ${s.hint}`);
        for (const c of s.clash) bad(`${s.name}: ${c}`);
        for (const b of s.broken) bad(`${s.name} breaks "${b}"`);
      }
      if (SCROLLS[lang].includes(s.name) && !(s.hidden > 8 && s.hint)) bad(`${s.name} should scroll with a hint: hides ${s.hidden}px, hint ${s.hint}`);
      if (s.textPx !== null && s.textPx < 10.5) bad(`${s.name} chart text is ${s.textPx.toFixed(1)}px`);
      if (s.name === "short" && s.height > height * 0.45) bad(`a two-line section is ${s.height}px high`);
    }
  }
  checked++;
  await page.screenshot({ path: join(out, `${slug}-${lang}-${width}.png`), fullPage: true });
  await page.close();
}

try {
  const jobs = [];
  for (const slug of slugs) for (const [lang, deck] of Object.entries(DECKS)) {
    const file = join(out, `${slug}-${lang}`);
    writeFileSync(`${file}.md`, `---\ntitle: Phone\nlang: ${lang === "zh" ? "zh-CN" : lang}\ntheme: ${slug}\n---\n${deck.slides.map(([, md]) => md).join("\n\n---\n\n")}\n`);
    writeFileSync(`${file}.data.json`, JSON.stringify({ values, charts: deck.charts }));
    execFileSync(process.execPath, [join(root, "node_modules/tsx/dist/cli.mjs"), join(root, "scripts/build-deck.ts"), `${file}.md`, `${file}.html`]);
    for (const size of WIDTHS) jobs.push(() => visit(slug, lang, pathToFileURL(`${file}.html`).href, size));
  }
  await Promise.all(Array.from({ length: 3 }, async () => { for (let job; (job = jobs.shift());) await job(); }));
} finally {
  await browser.close();
}
console.log(`screenshots: ${out}`);
if (problems.length) {
  console.error(problems.map((p) => `✗ ${p}`).join("\n"));
  process.exit(1);
}
console.log(shotsOnly ? `${checked} pages shot` : `✓ ${checked} pages: small tables and charts show whole, wide ones scroll, every section counts as read`);
