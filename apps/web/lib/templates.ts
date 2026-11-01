// Starter Markdown for a proposal: the eight-section skeleton from PRD 5.2.
// Placeholders use the deck conventions: [[待补充: …]] highlights a missing fact, {{src: …}} is a source chip.
export type TemplateVars = { company: string; customer: string; country: string; rep: string; whatsapp?: string; title: string };

export function proposalTemplate(lang: string, v: TemplateVars) {
  const wa = v.whatsapp ? `https://wa.me/${v.whatsapp.replace(/\D/g, "")}` : "https://wa.me/";
  if (lang.startsWith("zh")) {
    return `---
title: ${v.title}
theme: vault
lang: zh-CN
---

<!-- .class: cover -->
# ${v.title}

为 ${v.customer || "客户"}${v.country ? " · " + v.country : ""} 定制 · ${v.company}

---

## 关于我们

### 公司简介
- 成立于 [[待补充: 年份]]，专注出口 [[待补充: 年数]] 年
- 年产能 [[待补充: 数量]] {{src: 公司介绍.pdf p.2}}
- 已出口 [[待补充: 国家数]] 个国家

---

<!-- .class: split -->
## 为什么选我们

### 品质
- 核心部件采用 [[待补充: 品牌]]
- 出厂前 100% 质检并提供带照片的 QC 报告

### 服务
- 24 小时内回复正式报价
- 支持 OEM / ODM 与定制包装

---

## 产品方案

| 型号 | 规格 | 认证 |
| --- | --- | --- |
| [[待补充: 型号 A]] | [[待补充: 规格]] | [[待补充: 认证]] |
| [[待补充: 型号 B]] | [[待补充: 规格]] | [[待补充: 认证]] |

---

## 报价

**FOB 宁波 · 美元 · 30 天内有效**

| 型号 | MOQ | 单价 | 交期 |
| --- | --- | --- | --- |
| [[待补充: 型号 A]] | [[待补充: MOQ]] | [[待补充: 单价]] | [[待补充: 天数]] 天 |

付款方式：30% T/T 定金，70% 见提单副本

---

## 认证与案例

- 认证：[[待补充: ISO 9001 / CE / BSCI …]]
- 合作客户：[[待补充: 同地区客户案例]]

---

## 交期与合作流程

1. 确认 PI，收到定金
2. 样品 / 图纸确认（7 天）
3. 批量生产（[[待补充: 天数]] 天）
4. 出运前 QC 报告，装柜发运

---

<!-- .class: center -->
## 联系我们

**${v.rep}** · ${v.company}

[WhatsApp 一键聊天](${wa}) · [索取正式报价](mailto:?subject=${encodeURIComponent(v.title)})
`;
  }
  return `---
title: ${v.title}
theme: vault
lang: ${lang || "en"}
---

<!-- .class: cover -->
# ${v.title}

Prepared for ${v.customer || "our customer"}${v.country ? " · " + v.country : ""} · ${v.company}

---

## About us

### Company
- Founded in [[To confirm: year]], exporting for [[To confirm: years]] years
- Annual capacity [[To confirm: volume]] {{src: company-profile.pdf p.2}}
- Shipped to [[To confirm: number]] countries

---

<!-- .class: split -->
## Why us

### Quality
- Core components from [[To confirm: brand]]
- 100% inspection and a photo QC report before every shipment

### Service
- Formal quotation within 24 hours
- OEM / ODM and custom packaging available

---

## Product proposal

| Model | Spec | Certification |
| --- | --- | --- |
| [[To confirm: model A]] | [[To confirm: spec]] | [[To confirm: cert]] |
| [[To confirm: model B]] | [[To confirm: spec]] | [[To confirm: cert]] |

---

## Quotation

**FOB Ningbo · USD · valid 30 days**

| Model | MOQ | Unit price | Lead time |
| --- | --- | --- | --- |
| [[To confirm: model A]] | [[To confirm: MOQ]] | [[To confirm: price]] | [[To confirm: days]] days |

Payment: 30% T/T deposit, 70% against B/L copy

---

## Certifications & references

- Certifications: [[To confirm: ISO 9001 / CE / BSCI …]]
- References: [[To confirm: customers in your region]]

---

## Lead time & process

1. PI confirmed, deposit received
2. Sample / drawing approval (7 days)
3. Mass production ([[To confirm: days]] days)
4. Pre-shipment QC report, loading and departure

---

<!-- .class: center -->
## Let's talk

**${v.rep}** · ${v.company}

[Chat on WhatsApp](${wa}) · [Request a formal quote](mailto:?subject=${encodeURIComponent(v.title)})
`;
}

export const LANGS: { code: string; label: string }[] = [
  { code: "en", label: "English" }, { code: "de", label: "Deutsch" }, { code: "fr", label: "Français" }, { code: "es", label: "Español" },
  { code: "ar", label: "العربية" }, { code: "ru", label: "Русский" }, { code: "ja", label: "日本語" }, { code: "pt", label: "Português" }, { code: "zh-CN", label: "中文" },
];
