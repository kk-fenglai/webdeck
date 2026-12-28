// The numbers, sizes and model names a person writes are what a reader sees, also after someone changed a word next to them.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildDeck, decodeEntities } from "../../../packages/deck/src/markdown";
import type { DeckData } from "../../../packages/deck/src/data";
import { readerData } from "../../../packages/deck/src/shown";
import { inlineMarkdown, isPlainInline, type InlineNode } from "./inline-edit";

type El = InlineNode & { childNodes: El[]; textContent: string };
const VOID = /^(?:br|hr|img|input)$/i;
const text = (value: string): El => ({ nodeType: 3, textContent: value, childNodes: [] });
const block = (childNodes: El[]): El => ({ nodeType: 1, tagName: "P", textContent: childNodes.map((c) => c.textContent).join(""), childNodes });

/** The built page's slides as a tree. Reads what the builder writes, not any HTML. */
function tree(html: string): El {
  const root = block([]);
  const open = [root];
  for (const m of html.matchAll(/<!--[\s\S]*?-->|<\/([a-z][\w-]*)\s*>|<([a-z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|[^<]+|</gi)) {
    if (m[0].startsWith("<!--")) continue;
    if (m[1]) { if (open.at(-1)!.tagName === m[1].toUpperCase()) open.pop(); continue; }
    if (!m[2]) { open.at(-1)!.childNodes.push(text(decodeEntities(m[0]))); continue; }
    const attr = (name: string) => { const a = new RegExp(`\\s${name}="([^"]*)"`).exec(m[3]); return a && decodeEntities(a[1]); };
    const el: El = { nodeType: 1, tagName: m[2].toUpperCase(), textContent: "", childNodes: [], getAttribute: attr };
    open.at(-1)!.childNodes.push(el);
    if (!VOID.test(m[2])) open.push(el);
  }
  const fill = (n: El): string => (n.nodeType === 3 ? n.textContent : (n.textContent = n.childNodes.map(fill).join("")));
  fill(root);
  return root;
}
const all = (n: El): El[] => [n, ...n.childNodes.flatMap(all)];

/** What a reader sees: the text, with the numbers and dots a browser draws, and a name on whatever looks different. */
function seen(n: El): string {
  if (n.nodeType === 3) return n.textContent;
  const inside = n.childNodes.map(seen).join("");
  const items = (sign: (i: number) => string) => n.childNodes.filter((c) => c.tagName === "LI").map((c, i) => `${sign(i)} ${seen(c).trim()}`.trim()).join("\n");
  switch (n.tagName) {
    case "UL": return items(() => "•");
    case "OL": return items((i) => `${Number(n.getAttribute!("start") ?? 1) + i}.`);
    case "BR": return "[br]";
    case "A": return `[a ${n.getAttribute!("href")}|${inside}]`;
    case "DEL": case "EM": case "STRONG": case "CODE": case "BLOCKQUOTE": case "HR": case "IMG": case "INPUT": return `[${n.tagName.toLowerCase()} ${inside.trim()}]`;
    default: return inside;
  }
}

type Build = "readers" | "studio";
const BUILDS: Build[] = ["readers", "studio"];
const value = (key: string, n: number, unit?: string) => ({ key, label: key, value: n, unit, source: null, edited: null });
/** Numbers a page takes from its data: a, b and c without a unit, w and h in mm. */
const DATA = { values: { a: value("a", 10), b: value("b", 20), c: value("c", 30), w: value("w", 10, "mm"), h: value("h", 20, "mm") }, charts: {} } as DeckData;
const build = (md: string, who: Build) => buildDeck(md, who === "studio" ? { for: "studio", editable: true, data: DATA, themeCss: () => "" } : { for: "readers", data: readerData(DATA), themeCss: () => "" });
function slides(md: string, who: Build): El {
  const { html } = build(md, who);
  return tree(html.slice(html.indexOf('<main class="wd-deck">') + 22, html.indexOf("</main>")));
}

type Place = { md: (t: string) => string; find: (root: El) => El | undefined; cell?: true; notes?: true };
const first = (tag: string) => (root: El) => all(root).find((n) => n.tagName === tag);
const PLACES: Record<string, Place> = {
  text: { md: (t) => t, find: first("SECTION") },
  heading: { md: (t) => `## ${t}`, find: first("H2") },
  list: { md: (t) => `- ${t}`, find: first("LI") },
  table: { md: (t) => `| a | b |\n| --- | --- |\n| c | ${t.replace(/\|/g, "\\|")} |`, find: (root) => all(root).filter((n) => n.tagName === "TD")[1], cell: true },
  notes: { md: (t) => `x\n\n???\n${t}`, find: first("ASIDE"), notes: true },
};
const shown = (place: Place, md: string, who: Build) => {
  const at = place.find(slides(md, who));
  return at ? at.childNodes.map(seen).join("").trim() : "(not on the page)";
};

/** Types `more` at the end of the block that holds the text, the way the studio does, and gives the new source. Null when there is nothing to click. */
function type(place: Place, md: string, more: string): string | null {
  const root = place.find(slides(md, "studio"))!;
  const el = all(root).filter((n) => n.getAttribute?.("data-wd-at") && isPlainInline(n))[0];
  if (!el) return null;
  const [start, end] = el.getAttribute!("data-wd-at")!.split(":").map(Number);
  el.childNodes.push(text(more));
  return md.slice(0, start) + inlineMarkdown(el, place.cell) + md.slice(end);
}

/** `source` shows as `reads` in every place, on both pages, and still does after a letter was typed next to it, twice. */
function holds(source: string, reads = source, skip: string[] = []) {
  for (const [name, place] of Object.entries(PLACES)) {
    if (skip.includes(name)) continue;
    const md = place.md(source);
    for (const who of BUILDS) assert.equal(shown(place, md, who), reads, `${name}, ${who}: ${source}`);
    if (place.notes) continue;
    const once = type(place, md, "改");
    if (once === null) { assert.equal(source, "100.", `${name}: nothing to click in ${source}`); continue; }
    const twice = type(place, once, "改")!;
    for (const who of BUILDS) {
      assert.equal(shown(place, once, who), `${reads}改`, `${name}, ${who}, after typing: ${once}`);
      assert.equal(shown(place, twice, who), `${reads}改改`, `${name}, ${who}, after typing twice: ${twice}`);
    }
  }
}

const RANGES = ["3~5 天，8~10 人", "US$3~5，US$8~10", "约 ~5 kg，~8 kg"];
const SIZES = ["10*20*30 mm", "尺寸 10*20 mm，30*40 mm", "10*20*30*40", "10*20 mm*"];
const MODELS = ["<A1>型", "<M8> 螺丝", "尺寸<b10>毫米", "<A1>", "</A1>", "<SUS-304/> 板", "<A1 B2>"];

test("a single ~ is a character: ranges are not struck through", () => { for (const t of RANGES) holds(t); });
test("a * between two digits is a character: sizes keep their signs", () => { for (const t of SIZES) holds(t); });
test("a * between letters or digits is a character: sizes with units and names of sides keep their signs", () => {
  for (const t of ["10mm*20mm*30mm", "L*W*H", "A1*B2*C3", "1.5m*2m*3m", "箱 10mm*20mm，20cm*30cm", "10mm*20*30cm", "10 mm*20 mm*30 mm", "**10mm*20mm*30mm** 起"]) holds(t, t.replace(/\*\*(.*)\*\*/, "[strong $1]"));
});
test("a number from the data counts as a number next to a *", () => {
  holds("{{v:a}}*{{v:b}}*{{v:c}}", "10*20*30");
  holds("{{v:a}}*20*{{v:c}}", "10*20*30");
  holds("20*{{v:b}}*5", "20*20*5");
  holds("{{v:a}}mm*{{v:b}}mm*{{v:c}}mm", "10mm*20mm*30mm");
  holds("{{v:w}}*{{v:h}}*5", "10 mm*20 mm*5");
  holds("{{v：a}}*{{v: b }}*L", "10*20*L");
});
test("a * after a number with a unit and before a number is a character", () => {
  for (const unit of ["毫米", "厘米", "公分", "米", '"', "″", "“", "”", "'", "′", "‘", "’"]) for (const gap of ["", " "]) {
    holds(`10${gap}${unit}*20${gap}${unit}*30${gap}${unit}`);
    holds(`{{v:a}}${gap}${unit}*{{v:b}}${gap}${unit}*{{v:c}}${gap}${unit}`, `10${gap}${unit}*20${gap}${unit}*30${gap}${unit}`);
  }
  holds('10"*20mm*30厘米，5\'*6*7 米');
  holds("10mm*{{v:b}}毫米*30 cm", "10mm*20毫米*30 cm");
  holds('尺寸 **10"*20"** 左右', '尺寸 [strong 10"*20"] 左右');
});
test("a slanted word in a sentence stays slanted, also when it is a size", () => {
  holds("这是*重点*内容", "这是[em 重点]内容");
  holds("第*1*步", "第[em 1]步");
  holds("*10mm*", "[em 10mm]");
  holds("尺寸*10mm*左右", "尺寸[em 10mm]左右");
  holds("10 米*重点*内容", "10 米[em 重点]内容");
  holds("10 mm * 20 mm * 30 mm");
});
test("doubled and tripled * next to a size do what they did", () => {
  holds("**10mm*20mm** 起", "[strong 10mm*20mm] 起");
  holds("10mm**20mm**30mm", "10mm[strong 20mm]30mm");
  holds('尺寸**10"*20"**左右');
  holds("**10**mm，**20**mm", "[strong 10]mm，[strong 20]mm");
  for (const who of BUILDS) assert.equal(shown(PLACES.text, "10mm***20mm***30mm", who), "10mm[em [strong 20mm]]30mm");
});
test("a choice made on purpose: a * inside an English word is shown, so that L*W*H is", () => { holds("un*frigging*real"); });

test("a long text of sizes is read quickly", () => {
  for (const [bit, times] of [["a*", 10_000], ["10mm*20mm ", 8000], ["{{v:a}}*", 5000], ["**10*20** ", 4000]] as const) {
    const start = performance.now();
    build(bit.repeat(times), "readers");
    const ms = performance.now() - start;
    assert.ok(ms < 2000, `${times} times ${bit}: ${Math.round(ms)} ms`);
  }
});

test("a model name in angle brackets is shown", () => { for (const t of MODELS) holds(t); });

test("what was right before stays as it was", () => {
  for (const t of [
    "3~5 天", "100~200", "50% ~ 60%，70% ~ 80%", "3*5", "10 * 20 * 30", "M8_20", "SKU_A_1", "10^3", "$100 和 $200", "A\\B", "C:\\new\\1", "A&B", "AT&T",
    "<5mm", "< 5mm", "温度 <5℃ 且 >0℃", "a<b 且 c>d", "[1]", "(1)", "-5°C", "+86 138", "#1", "1.5 米", "2026. 12. 24", "100.", ":100:", ":: 1 ::", ":)", "３～５", "28,000 元～30,000 元",
  ]) holds(t);
  for (const url of ["https://a.com/x_y_z?a=1*2*3", "https://a.com/~me/~you", "https://a.com/a(1)_b"]) holds(url, `[a ${url}|${url}]`);
  for (const who of BUILDS) for (const t of ["-5°C", "+86 138", "#1", "1.5 米", "100."]) assert.equal(shown(PLACES.text, `温度\n${t}`, who), `温度\n${t}`);
});

test("bold, slanted and struck text still look so, also around ranges, sizes and models", () => {
  holds("**粗** *斜* ~~原价~~", "[strong 粗] [em 斜] [del 原价]");
  holds("**10*20*30 mm** 和 **3~5 天**", "[strong 10*20*30 mm] 和 [strong 3~5 天]");
  holds("*尺寸 10*20 mm* 起", "[em 尺寸 10*20 mm] 起");
  holds("~~3~5 天，8~10 人~~ 现货", "[del 3~5 天，8~10 人] 现货");
  holds("**<A1>型** 第*1*步，*5* 件", "[strong <A1>型] 第[em 1]步，[em 5] 件");
  for (const who of BUILDS) assert.equal(shown(PLACES.text, "***又粗又斜***", who), "[em [strong 又粗又斜]]");
});

test("a name that is no HTML element is text only, whatever is written in the tag", () => {
  for (const tag of [
    '<A1 onclick="alert(1)">', '<A1 title="<img src=x onerror=alert(1)>">', "<A1 title='<script>alert(1)</script>'>", '<M8 a="</p><iframe src=x>">',
    '<my-tag onload="alert(1)">', "<scripts>", "<imgx src=x onerror=alert(1)>", '<A1/title="1">',
  ]) for (const md of [tag, `型号 ${tag} 一件`]) {
    holds(md);
    for (const place of Object.values(PLACES)) for (const who of BUILDS) {
      const made = all(slides(place.md(md), who)).map((n) => n.tagName ?? "").filter((n) => !/^(?:P|H2|UL|LI|SPAN|TABLE|THEAD|TBODY|TR|TH|TD|SECTION|ASIDE|)$/.test(n));
      assert.deepEqual(made, [], md);
    }
  }
});

test("HTML people have always put in slides still works", () => {
  holds("一行<br>两行", "一行[br]两行", ["text", "heading", "list"]);
  for (const html of ["a<br>b", "a<BR/>b", '<span style="color:red">红</span> 字', "<b>粗</b> 字", "H<sub>2</sub>O", '看 <img src="https://a.com/1.png" alt="图">']) {
    for (const who of BUILDS) {
      const page = build(html, who).html;
      assert.ok(page.includes(html), `${who}: ${html}`);
    }
  }
  const drawing = '<div class="box">\n<svg viewBox="0 0 9 9">\n\n<linearGradient id="g"></linearGradient>\n\n<path d="M0 0"/>\n\n</svg>\n</div>';
  for (const who of BUILDS) {
    const tags = all(slides(drawing, who)).map((n) => n.tagName);
    for (const tag of ["DIV", "SVG", "LINEARGRADIENT", "PATH"]) assert.ok(tags.includes(tag), `${who}: ${tag}`);
  }
});

const PAGE = Object.entries(PLACES).filter(([, p]) => !p.notes);
const TYPED_MARKS = ["[[待补充: 名字]]", "[[TODO：名字]]", "[[To confirm: name]]", "{{src: 表.xlsx}}", "{{v:a}}", "{{chart: a}}", "<!-- 注释 -->", "<!-- .class: cover -->", "<!-- steps -->"];
/** The slides' own marks, and what the studio's page has for each. */
const REAL_MARKS = { "[[待补充: 名字]]": "wd-todo", "[[To confirm: name]]": "wd-todo", "{{src: 表.xlsx}}": "wd-src", "{{v:a}}": "wd-v", "{{v:gone}}": "wd-todo" };
const marks = (place: Place, md: string, who: Build, name: string) => all(place.find(slides(md, who))!).filter((n) => n.getAttribute?.("class")?.split(" ").includes(name)).length;

test("a mark that is there stays a mark, letter for letter, while words are typed on its line, and one that is typed is only words", () => {
  for (const [mark, name] of Object.entries(REAL_MARKS)) for (const [where, place] of PAGE) for (const line of [mark, `前 ${mark} 后`, `前 **${mark}**，后`]) {
    let md = place.md(line);
    for (const more of [" 改", ` ${mark}`, " 改", " <!-- 改 -->"]) {
      const was = md, before = shown(place, was, "readers");
      md = type(place, was, more)!;
      const at = `${where}: ${JSON.stringify(md)}`;
      assert.ok(md.startsWith(was.slice(0, was.indexOf(mark) + mark.length)) && md.split(mark).length === 2, `the source of the mark changed, ${at}`);
      for (const who of BUILDS) assert.equal(marks(place, md, who, name), 1, `${who}, ${at}`);
      assert.equal(shown(place, md, "readers"), `${before}${more}`, at);
    }
  }
});

test("a line with a chart in it is not typed in, and one beside a chart leaves it alone", () => {
  for (const [, place] of PAGE) assert.equal(type(place, place.md("前 {{chart: a}} 后"), "改"), null);
  assert.equal(type(PLACES.text, "甲\n\n{{chart: a}}\n", " {{chart: a}}"), "甲 &#123;{chart: a}}\n\n{{chart: a}}\n");
});

test("marks that were typed stay words and do not grow, however often the line is changed", () => {
  for (const t of TYPED_MARKS) for (const [where, place] of PAGE) {
    let md = place.md(fresh(place, t, "readers").source);
    const first = md;
    for (let n = 1; n <= 4; n++) {
      md = type(place, md, "改")!;
      assert.equal(md.replace(/改+/, ""), first, where);
      for (const who of BUILDS) assert.equal(shown(place, md, who), t + "改".repeat(n), `${where}, ${who}: ${md}`);
    }
  }
});

test("a mark typed right behind an address stays words too", () => {
  for (const t of ["https://example.com/[[待补充: 名字]]", "https://example.com/{{src:a}}", "https://example.com/<!-- steps -->"]) for (const [where, place] of PAGE) {
    let md = place.md(fresh(place, t, "readers").source);
    for (let n = 0; n <= 4; n++) {
      for (const who of BUILDS) assert.equal(place.find(slides(md, who))!.textContent.trim(), t + "改".repeat(n), `${where}, ${who}: ${md}`);
      const next = type(place, md, "改")!;
      if (n > 1) assert.equal(next.length - md.length, 1, `${where} grows: ${md} ${next}`);
      md = next;
    }
  }
});

/** The text typed into an empty block of the page: its source, and what a reader then sees. */
function fresh(place: Place, t: string, who: Build) {
  const source = inlineMarkdown(block([text(t)]), place.cell);
  const md = place.md("@@").replace("@@", () => source);
  return { source, reads: shown(place, md, who) };
}
test("what is typed on the page is what a reader sees", () => {
  for (const t of [...RANGES, ...SIZES, ...MODELS, ">10", "> 10 件", ">=10", "~~5~~", "~~~", "3~~5", "3*5*6", "价格*不含税，运费*另计", "[A1](B2)", "# 1", "- 5°C", "1) 甲", "3. 甲", "A|B|C", "_A1_ 型", "`A1`", "A&lt;5", "5\\*3", ...TYPED_MARKS]) {
    for (const [name, place] of PAGE) for (const who of BUILDS) {
      const { source, reads } = fresh(place, t, who);
      assert.equal(reads, t, `${name}, ${who}: ${source}`);
    }
  }
});

test("3000 texts of signs and numbers typed at random read as typed", () => {
  const BITS = ["1", "20", "A", "型", "~", "~", "*", "*", "_", "<", ">", "<A1>", "[", "]", "(", ")", "`", "\\", "|", "&", "&lt;", "#", "-", "+", ".", " ", " ", "!", ":", "="];
  let x = 20261224;
  const roll = (n: number) => { x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff; return (x >> 8) % n; };
  for (let round = 0; round < 3000; round++) {
    const t = Array.from({ length: 1 + roll(9) }, () => BITS[roll(BITS.length)]).join("").trim();
    if (!t) continue;
    const [name, place] = PAGE[round % PAGE.length];
    const { source, reads } = fresh(place, t, "readers");
    assert.equal(reads, t, `round ${round}, ${name}: ${source}`);
  }
});

test("an address typed on the page is not changed and opens as typed", () => {
  for (const url of ["https://a.com/x_y_z?a=1*2*3", "https://a.com/a(1)_b", "https://a.com/~me/~you", "https://a.com/_a_/*b*c", "https://a.com/?a=[1]&b=2"]) {
    for (const [name, place] of PAGE) for (const who of BUILDS) for (const t of [url, `见 ${url} 和 *注* 3~5`]) {
      const { source, reads } = fresh(place, t, who);
      assert.ok(source.includes(url), `${name}: ${source}`);
      assert.equal(reads, t.replace(url, () => `[a ${encodeURI(url)}|${url}]`), `${name}, ${who}: ${source}`);
    }
  }
  for (const t of ["www.*A1*.x", "https://*A1*", "https://a.com/x*", "https://a.com/?a&amp;b", "https://a.com/x<A1>"]) for (const [name, place] of PAGE) {
    const { source, reads } = fresh(place, t, "readers");
    assert.equal(reads.replace(/\[a [^|]*\|([^\]]*)\]/, "$1"), t, `${name}: ${source}`);
  }
});

test("an address in a text that is changed keeps its characters in the source", () => {
  const url = "https://a.com/~me/~you?a=1*2*3";
  assert.equal(type(PLACES.text, `见 ${url} 吧`, "改"), `见 <${url}> 吧改`);
  assert.equal(type(PLACES.text, `见 [官网](${url}) 吧`, "改"), `见 [官网](${url}) 吧改`);
  holds("[见 https://a.com/\\*b\\* 页](https://b.com/) 吧", "[a https://b.com/|见 https://a.com/*b* 页] 吧");
  holds("[**https://a.com/**](https://a.com/) 吧", "[a https://a.com/|[strong https://a.com/]] 吧");
});

test("the page list and the statistics name a page as it was written", () => {
  for (const title of [...RANGES, ...SIZES, ...MODELS, "10*20*30 M8_20 3~5，8~10"]) for (const who of BUILDS) {
    assert.deepEqual(build(`## ${title}\n\n字`, who).slideTitles, [title], who);
  }
});

test("Markdown is read in one place, with one set of rules", () => {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const files = ["packages/deck/src", "apps/web/lib", "apps/web/app", "apps/web/components"]
    .flatMap((dir) => readdirSync(root + dir, { recursive: true, encoding: "utf8" }).map((f) => `${dir}/${f}`))
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f));
  assert.ok(files.length > 200, `${files.length} files`);
  assert.deepEqual(files.filter((f) => /["']marked["']/.test(readFileSync(root + f, "utf8"))), ["packages/deck/src/markdown.ts"]);
  const source = readFileSync(`${root}packages/deck/src/markdown.ts`, "utf8");
  assert.equal(source.match(/new Marked\(/g)?.length, 1, "one set of rules");
  assert.ok(!/import \{[^}]*\bmarked\b[^}]*\} from "marked"/.test(source), "the library's own instance has its own rules");
});
