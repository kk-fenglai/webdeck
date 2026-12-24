// The words the renderer itself writes into a page, in Chinese for a Chinese page and in English for any other.
const ZH = {
  missing: "缺少数据", fileDeleted: "文件已删除", knowledge: "知识库", todo: "待补充", colon: "：",
  todoTitle: "未在知识库中找到", slide: (n: number) => `第 ${n} 页`,
  /** Whether a reader of the page can read a name the company gave something. */
  reads: (name: string): boolean => !!name,
};
export type Words = typeof ZH;
const EN: Words = {
  missing: "Missing data", fileDeleted: "File deleted", knowledge: "Knowledge base", todo: "To confirm", colon: ": ",
  todoTitle: "Not found in the approved knowledge base", slide: (n) => `Slide ${n}`,
  reads: (name) => !!name && !/\p{Script=Han}/u.test(name),
};

/** The language of a page that names none. */
export const DEFAULT_LANG = "zh-CN";
export const wordsFor = (lang: string = DEFAULT_LANG): Words => (/^zh\b/i.test(lang) ? ZH : EN);
