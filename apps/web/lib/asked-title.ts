// The title a request names for its page, word for word. A wrong guess would name the page for good, so whatever is in
// doubt names nothing. Pure: the browser and the server must read the same title from the same request.

/**
 * Every run of white space as one sign: a line break if it holds one, because a title ends there, or else a space. The
 * expressions below ask for one sign at most. Asking for any number of them, they tried a long run from every place in it.
 */
const compact = (s: string) => s.replace(/\s+/g, (run) => (/[\r\n\u2028\u2029]/.test(run) ? "\n" : " "));

const PAGE_ZH = "封面|页面|网页|网站|幻灯片|报告|方案|报价单|画册|PPT|整份|它";
const LEAD_ZH = `(?<=^\\s?|[\\s，。；！？、,.;!?：:（(]|把|将|给|请|让|主|大|总|(?:${PAGE_ZH})的?)标题`;
const CALLED_ZH = "(?:就|要|请|应该|必须)?(?:叫做|叫作|叫|命名为|取名为?)";
const SAID_ZH = `(?:${CALLED_ZH}|(?:就|要|请|应该|必须)?(?:定为|设为|写成|写|改成|改为|换成|就用|是|为))`;

const LEAD_EN = "(?<=^\\s?|[.!?;,:(，。；：、•*-]\\s?|\\b(?:the|page|deck|presentation|slides|report|proposal|catalogue|catalog|quotation|cover|main|with|and|a|its)\\s)title";
const CALLED_EN = "(?:(?<=^\\s?|[.!?;,，。；]\\s?|\\b(?:and|please|just|then|let's|also|I (?:want|like) to|I(?: woul|')d like to)\\s)(?:call|name|title) it"
  + "|(?<!\\b(?:slide|section|chapter|sheet|file|book|article|column|tab|table|chart|part|paragraph|video|attachment|pdf|document|page \\d+)\\s)\\b(?:en)?titled)";
const SAID_EN = "(?:\\s(?:should be|must be|will be|is|to|as|reads|should read))?";

const QUOTED = "(「[^「」\\n]+」|『[^『』\\n]+』|“[^“”\\n]+”|\"[^\"\\n]+\"|《[^《》\\n]+》|【[^【】\\n]+】|‘[^‘’\\n]+’)";
/** Up to the end of the clause. A comma or point inside a number, and the point of an abbreviation, do not end it. */
const PLAIN = "((?:[^\\n，。；！？,;!?.「『“\"《【]|(?<=\\d)[,.](?=\\d)|\\.(?!\\s|$)|(?<=\\b(?:Co|Ltd|Inc|St|Mr|Mrs|Dr|No|vs))\\.)+)([?？]?)";

const quoted = new RegExp(`(?:${LEAD_ZH}(?:${SAID_ZH}\\s?[:：]?|\\s?[:：])\\s?|(?:${LEAD_EN}${SAID_EN}|${CALLED_EN})\\s?[:：]?\\s?)${QUOTED}(?=(.{0,12}))`, "gimu");
const plainZh = new RegExp(`${LEAD_ZH}(?:${CALLED_ZH}\\s?[:：]?|\\s?[:：])\\s?${PLAIN}`, "gimu");
const colonEn = new RegExp(`${LEAD_EN}\\s?[:：]\\s?${PLAIN}`, "gimu");
const calledEn = new RegExp(`${CALLED_EN}\\s${PLAIN}`, "gimu");

/** After a quoted title: one of several, a question, or words about the thing that has that title. */
const NOT_AFTER = /^\s?(?:的|和|或|还是|不|好不好|好吗|行吗|可以吗|怎么样|吗|那|这|一[列栏行页]|[、?？]|or\b|and\s?["“]|["「“『])/i;
/** On a line about one slide, the title is that slide's. */
const ONE_SLIDE = /(?:第\s?[一二三四五六七八九十\d]+|每一?|这一?)\s?[页张屏]|\b(?:slide|page|each|every)\s(?:\d+|slide|page)\b/i;

const COLOUR_ZH = "[深浅亮暗]?(?:红|橙|黄|绿|蓝|紫|黑|白|灰|金|粉|棕)色?(?:$|的|字|大字|粗体|加粗|背景|底)";
/** What a title should be like, or who decides it: not a title. */
const ABOUT_ZH = new RegExp("^(?:要|用|请|得|别|不要|不用|不能|不超|尽量|最好|简短|简洁|醒目|突出|居[中左右]|左对齐|加粗|加大|放大(?!镜)|放在|换|改|随便|随意|自拟|待定|待补充|暂定$|暂无|无$|没有$|同上"
  + `|你|您|我来|AI(?=来|自|定|写|起|取|帮)|人(?=眼前|一|看|记|过目)|起来|响亮|大[一点气]|[小短长]一|再|更|字体|字号|黑体|宋体|楷体|${COLOUR_ZH}|\\d+\\s?(?:号|px|pt|个?字|行)|[一两二三]\\s?(?:行|句话|个字))`
  + "|什么|啥|哪|怎么|如何$|好不好|行不行|或者|还是|一点$|一些$|吗$|呢$|字以内|字左右|都行|由你|看着办|、.*、", "i");
const ABOUT_EN = /^(?:should|must|needs?|make|keep|use|be|is|in|at|on|to|bold|short|bigg?e?r?|larger?|small(?:er)?|cent(?:er|re)d|left|right|catchy|something|anything|whatever|what|none$|n\/a|tb[da]|untitled|same|up to|max(?:imum)?|any|your?|it|a day|less|more|under \d|a (?:short|catchy|bold|clear)|(?:(?:dark|light|deep) )?(?:red|blue|green|black|white|gr[ea]y|gold|orange|yellow|navy|purple)(?:$| (?:text|font|letters|colou?r|bold|on|and))|\d+ ?(?:px|pt|words?|char\w*|lines?)|font|serif|sans|all caps|uppercase|lowercase)(?![\p{L}\d])/iu;
/** What stands after "Title:" in a contact's details. */
const JOB = /\b(?:manager|director|officer|c[etf]o|founder|president|engineer|buyer|executive|assistant|representative)$|^(?:mr|mrs|ms|dr)\.?$/i;
const EMPTY = /^(?:[\s＿_….·—-]*|x{2,})$|\[\[/i;

const HAN = /\p{Script=Han}/u;
const SMALL = /^(?:an?|and|as|at|by|for|from|in|of|on|the|to|vs|with|de|&)$/i;
/** "The Alpine Range": every word but the small ones has a capital or a number, so the words after a title are not in it. */
const headline = (s: string) => {
  const words = s.split(" ");
  return !SMALL.test(words.at(-1)!) && /^[^\p{L}\d]*[\p{Lu}\d]/u.test(s) && words.every((w) => SMALL.test(w) || !/\p{L}/u.test(w) || /^[^\p{L}\d]*[\p{Lu}\d]/u.test(w));
};

const tidy = (s: string) => {
  const flat = s.replace(/\s+/g, " ").trim();
  // "(title: X) for the boss": the bracket was opened before the title
  return (/[（(]/.test(flat) ? flat : flat.replace(/[）)].*$/, "")).trim();
};
const about = (title: string) => EMPTY.test(title) || ABOUT_ZH.test(title) || (ABOUT_EN.test(title) && !(title.includes(" ") && headline(title)));

/** The title a request names for its page ("标题叫 X", "title: X", "call it X"), or null when it names none, or more than one. */
export function askedTitle(request: string): string | null {
  const message = compact(request);
  const found = new Set<string>();
  /** The line looked at last, and where it first speaks of one slide. Kept, so a line full of titles is read once. */
  let line = { start: 0, end: -1, slide: 0 };
  const ofOneSlide = (at: number) => {
    if (at < line.start || at > line.end) {
      const start = message.lastIndexOf("\n", at) + 1, next = message.indexOf("\n", at), end = next < 0 ? message.length : next;
      const m = ONE_SLIDE.exec(message.slice(start, end));
      line = { start, end, slide: m ? start + m.index + m[0].length : Infinity };
    }
    return line.slide <= at;
  };
  const take = (at: number, title: string, longest: number) => {
    if (title && title.length <= longest && !about(title) && !ofOneSlide(at)) found.add(title);
  };
  for (const m of message.matchAll(quoted)) if (!NOT_AFTER.test(m[2])) take(m.index, tidy(m[1].slice(1, -1)), 120);
  for (const m of message.matchAll(plainZh)) {
    const own = m[1].split(/\s(?=内容|风格|包括|包含|面向|给|请|要|用|做|帮|副标题|正文|第\s?[一二三四五\d]+\s?页)/)[0];
    if (!m[2]) take(m.index, tidy(own).replace(/(?:吧|就行|就好|即可)$/, ""), 60);
  }
  for (const m of message.matchAll(colonEn)) if (!m[2] && !JOB.test(tidy(m[1]))) take(m.index, tidy(m[1]), 60);
  for (const m of message.matchAll(calledEn)) if (!m[2] && (HAN.test(m[1]) || headline(tidy(m[1])))) take(m.index, tidy(m[1]), 60);
  return found.size === 1 ? [...found][0] : null;
}
