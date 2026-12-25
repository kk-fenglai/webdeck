export const FIRST = {
  zh: "# 报价甲\n\n单价 {{v:price}}，交期 30 天\n\n---\n\n## 第二页\n\n外箱 24 个装\n",
  en: "# The first offer\n\nUnit price {{v:price}}, delivery in 30 days\n\n---\n\n## Second page\n\n24 pieces to a carton\n",
};
export const CHANGED = { zh: FIRST.zh.replace("报价甲", "报价新"), en: FIRST.en.replace("The first offer", "The new offer") };
export const LIVE = ["de", "es", "fr", "ja", "pt", "ru"];
export const priceIs = (value: number) => ({ key: "price", label: "price", value, unit: "USD", source: null, edited: null });
