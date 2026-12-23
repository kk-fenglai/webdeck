// The one list of names that mark what a company keeps from its customers: its cost, its margin, "do not share". Pure, no DB.
import { cardFacts, SPEC_FIELD, type KnowledgeCard } from "./cards";

const anyOf = (...parts: string[]) => new RegExp(parts.join("|"), "gu");

/** The company's own cost, so that what follows is no trade term: "our cost and freight". */
const OWN_ZH = "(?<!我司|我方|产品|单位|材料|出厂|工厂|总)", OWN_EN = String.raw`(?<!\b(?:our|unit|net|factory|total|product|landed|base|material) )`;

/** Phrases that hold a word of STRONG and still describe the product, or what the customer pays or saves. */
const ORDINARY = anyOf(
  // CIF and CFR in full, a price that includes commission, a price after the tax refund: what the customer is quoted
  `${OWN_ZH}成本 ?(?:[,、+]|加|和|及|与) ?(?:保险|海?运费)`,
  String.raw`${OWN_EN}\bcosts?(?:,? (?:and|&) |, ?| ?[&+] ?| )(?:marine )?insurance\b|${OWN_EN}\bcosts?(?:,? (?:and|&) | ?[&+] ?)freight\b`,
  "含[^,;()]{0,4}佣金?|(?:不|不含|未|已|含)退税|退税后",
  String.raw`\b(?:incl\w*|excl\w*|with|without|no)\.? ?(?:\d[\d.]* ?%? ?)?(?:(?:agent'?s?|sales|your) )?commissions?\b|\bcommissions?[ -](?:free|incl\w*|excl\w*)`,
  "低成本|成本[更较]?低|更低的?成本|成本优势|成本效益|(?:降低|减少|节省|节约)[^,。;、]{0,6}成本|成本(?:降低|减少|节省|节约)",
  "(?:使用|运行|运营|维护|保养|能耗|用电|打印|模具|开模|样品|打样|运输|物流|快递|安装)成本",
  "保密(?:等?级|级别|性|协议|柜|锁|箱)|(?:鞋|大|中|垫)底价格|[改先引推促]进价",
  String.raw`\b(?:low|lower|reduced)[ -]costs?\b|\bcost[ -]?(?:effective|saving|efficient|free|performance)\w*|\b(?:reduc|sav|lower|cut)\w*(?: \w+){0,3} costs?\b`,
  String.raw`\b(?:running|operating|maintenance|energy|shipping|freight|delivery|courier|express|installation|tooling|mou?ld|sample|setup)(?: \w+)? costs?\b|\bcosts? per (?:page|print|use|hour|wash|cup|km|wear)\b`,
  String.raw`\b(?:safety|phase|gain|noise|page|edge|stability|error) margins?\b|\bmargins? of\b|\bmargins? ?\((?:mm|cm|in)\b`,
);

/** Internal wherever they stand, in a name or in a text. */
const STRONG = anyOf(
  "内部[^,;()]{0,2}价|成本|底价|最低(?:销?售|限|成交)?价|进价|进货价|拿货价|底线价|价格?底线|核算单?价|加价(?:率|幅度|比例)|采购[单总]?价|供应商(?:报|供)?价|毛利|净利|利润|佣金|退税",
  "保密|机密|(?:勿|不|禁止|严禁|禁)(?:得|可|能|要|宜|准|允许)?(?:外[传发泄]|转发|对外|给客户|发给?客户|让客户|告诉客户|泄露|泄密|公开)|客户(?:勿|不可|不能)[看见]",
  String.raw`\bcost(?:s|ing)?\b|\bcogs\b|\bmargins?\b|\bprofits?\b|\bmark ?-?ups?\b|\bg[pm] ?\(?%|\bcommissions?\b|\bconfidential\b|\binternal (?:\w+ )?price\b`,
  String.raw`\b(?:purchas(?:e|ing)|buy(?:ing)?|bottom|floor|lowest|reserve|min(?:imum)?\.?(?: sell(?:ing)?| sales?)?|supplier(?:'?s)?|vendor(?:'?s)?|in-?house) (?:price|quote|quotation)s?\b`,
  String.raw`\b(?:do not|don'?t|not to be|not for|never) (?:share|sharing|shared|disclos|distribut|circulat|forward|send|sent|show|external|customer|client|public)\w*`,
);

/** "Internal" also says where on a product something is: then the name has a word of PHYSICAL, and none of IDENTITY. */
const WEAK = anyOf(String.raw`内部|\binternal(?:ly)?\b`);
const IDENTITY = new RegExp(String.raw`价|费|编号|编码(?!器)|代码|货号|料号|仅|\bprice|\bquot|\bcode|\bnumber|\bno\b|\bonly\b`, "u");
const PHYSICAL = new RegExp([
  String.raw`尺寸|尺码|结构|容积|容量|空间|净空|[直半]?径|[长宽高深厚](?:度|[^\p{Script=Han}]|$)|长宽|材[质料]|涂层|镀|螺纹|牙|压|温|湿|接口|存储|储存|内存|闪存|电|零件|部件|组件|构造|布局|灯|照明|风扇|通风|散热|衬|表面|颜?色|体积|重量|形状|包装|填充|隔|层|线|通道|循环|冷却|过滤|阻|防|齿|轴|孔|槽|管|阀|密封|装饰|面料|口袋|工艺|处理器|噪|流[量道]|泵|传感|天线|麦克风|扬声器|机芯|机构|驱动|控制|加热|保温|架|抽屉|托盘|框|钢|铝|木|塑|玻璃|胆|照片|图片|视图`,
  String.raw`\b(?:diam\w*|dia|radius|dimensions?|dims?|sizes?|thread\w*|volumes?|capacit\w+|structure|construction|design|materials?|space|area|angle|width|height|length|depth|thickness|weight|pressure|temp\w*|memory|storage|batter\w+|power|voltage|current|frequency|resistance|impedance|gears?|coating|lining|liners?|finish|surface|parts?|components?|cooling|combustion|frame|layout|light\w*|fans?|filters?|pockets?|bore|clearance|leakage|antennas?|speakers?|mic\w*|sensors?|clock|ram|flash|drives?|wiring|cables?|connectors?|ports?|pipes?|tubes?|valves?|seal\w*|circulation|colou?rs?|pack\w*|insulation|mesh|rotor|walls?|shel(?:f|ves)|drawers?|compartments?|tank|teeth|splines?|hex|holes?|noise|software|system|display|oscillator|trigger|modem|gps|view|photos?|mm|cm|inch)\b`,
].join("|"), "u");

const plain = (s: string) => s.normalize("NFKC").replace(/’/g, "'").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_\s]+/g, " ")
  .replace(/(?<=\p{Script=Han}) (?=\p{Script=Han})/gu, "").toLowerCase().replace(ORDINARY, " ");
const first = (re: RegExp, text: string) => text.match(re)?.[0] ?? null;

/** The words in a text that say it holds something internal, or null. */
export const internalWords = (text: string): string | null => first(STRONG, plain(text));

/** Whether a column or a parameter with this name is internal. In doubt it is: the person is told, and can add it back. */
export function isInternalName(name: string): boolean {
  const text = plain(name);
  return !!first(STRONG, text) || (!!first(WEAK, text) && (IDENTITY.test(text) || !PHYSICAL.test(text)));
}

/** The fields of a card that hold something internal, as cardFacts names them. */
export const internalFields = (card: KnowledgeCard): string[] => cardFacts(card)
  .filter(({ field, text }) => field !== "name" && ((field.startsWith(SPEC_FIELD) && isInternalName(field.slice(SPEC_FIELD.length))) || internalWords(text)))
  .map(({ field }) => field);
