// Temporary: a quotation with a table in one of two columns, as a customer would write it.
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675" font-family="sans-serif"><rect width="1200" height="675" fill="#e9edf1"/><ellipse cx="600" cy="560" rx="330" ry="34" fill="#c3ccd4"/><rect x="330" y="150" width="540" height="390" rx="46" fill="#5b7f95"/><rect x="330" y="150" width="540" height="86" rx="40" fill="#46667a"/><rect x="390" y="290" width="420" height="180" rx="14" fill="#f7f7f5"/><text x="600" y="372" font-size="64" text-anchor="middle" fill="#2b3c47">HX-200</text><text x="600" y="430" font-size="34" text-anchor="middle" fill="#2b3c47">50 PCS / CARTON</text><circle cx="150" cy="90" r="34" fill="#c0392b"/><circle cx="1050" cy="90" r="34" fill="#c0392b"/></svg>`;
export const PIC = `<img alt="" src="data:image/svg+xml,${encodeURIComponent(svg)}">`, BAR = "{{chart:bar}}", C = "<!-- .class: split -->\n\n";
export const two = (h: string, a: string, x: string, b: string, y: string) => `${C}## ${h}\n\n### ${a}\n\n${x}\n\n### ${b}\n\n${y}`;
export const table = (rows: string[]) => { const r = rows.map((x) => `| ${x} |`); return [r[0], `|${"---|".repeat(rows[0].split("|").length)}`, ...r.slice(1)].join("\n"); };
export const FIVE = table(["型号 | 表面处理 | 起订量 | 单价 | 交期", "HX-200-BLK | Anodised | 5,000 pcs | US$1.20 | 25 天", "HX-220-SLV | Anodised | 5,000 pcs | US$1.35 | 25 天", "HX-250-BRS | Brushed | 3,000 pcs | US$1.68 | 30 天", "HX-300-CHR | Chrome | 2,000 pcs | US$2.10 | 35 天"]);
export const THREE = table(["型号 | 认证 | 出货港口", "HX-200-BLACK-MATTE | CE/RoHS/REACH-2027 | Ningbo-Beilun", "HX-250-BRASS-BRUSHED | CE/RoHS/UL-94V0 | Shanghai-Yangshan", "HX-300-CHROME-POLISHED | CE/RoHS/REACH-2027 | Shenzhen-Yantian"]);
export const WIDE = table(["Model | Certification | Specification | Incoterm | Quantity", "HX200-BLACK | EN61000 | 1200x800x640mm | FOB-Ningbo | 5000pcs/month", "HX220-SILVER | EN61000 | 1200x800x640mm | FOB-Ningbo | 5000pcs/month", "HX250-BRASS | UL94-V0 | 1400x900x720mm | FOB-Shanghai | 3000pcs/month", "HX300-CHROME | UL94-V0 | 1400x900x720mm | FOB-Shanghai | 2000pcs/month"]);
export const WIDER = table(["Model | Certification | Specification | Incoterm | Quantity", "HX200BLACK_MATTE | EN61000/UL94V0 | 1200x800x640mm | FOB-Ningbo | 5000pcs/month", "HX220SILVER_SATIN | EN61000/UL94V0 | 1200x800x640mm | FOB-Ningbo | 5000pcs/month", "HX250BRASS_BRUSHED | EN61000/UL94V0 | 1400x900x720mm | FOB-Shanghai | 3000pcs/month", "HX300CHROME_MIRROR | EN61000/UL94V0 | 1400x900x720mm | FOB-Shanghai | 2000pcs/month"]);
export const LONG3 = table(["Model | Drawing | Test report", "HX200-BLACK | HX200_BLACK_ANODISED_REV_C.dwg | EN61000_REPORT_2027.pdf", "HX250-BRASS | HX250_BRASS_BRUSHED_REV_B.dwg | UL94V0_REPORT_2027.pdf", "HX300-CHROME | HX300_CHROME_POLISHED_REV_A.dwg | EN61000_REPORT_2027.pdf"]);
export const SMALL = table(["型号 | 单价", "HX-200 | US$1.20", "HX-250 | US$1.68", "HX-300 | US$2.10"]);
export const TERMS = "- 报价 30 天内有效\n- 定金 30%，发货前付清余款\n- 每批货出厂前全检\n- 免费提供两件样品";
export const SHOTS: Record<string, string> = {
  "1 左图片 右 5 列表格": two("Quotation HX series", "Product", PIC, "Prices", WIDER),
  "2 左图片 右 3 列宽表格": two("Files for the HX series", "Product", PIC, "Drawings and reports", LONG3),
  "3 左图表 右 5 列表格": two("Quotation HX series", "Orders by quarter", BAR, "Prices", WIDER),
  "4 图片和表格同一栏 另一栏文字": two("HX 系列报价", "产品和价格", `${PIC}\n\n${WIDER}`, "付款条件", TERMS),
  "5 短表格 不变": two("HX 系列报价", "产品", PIC, "价格", SMALL),
  "6 稍微放不下的表格 不变": two("HX 系列报价", "产品", PIC, "价格", FIVE),
};
