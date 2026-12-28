"use client";
import { useLang, useT } from "@/components/i18n";
import type { Blocked, BlockedKind } from "@/lib/pages/blocked";

/** Tells the author what of the page readers will not get. Nothing when everything works. */
export function BlockedNote({ blocked }: { blocked: Blocked[] }) {
  const t = useT();
  const { lang } = useLang();
  if (!blocked.length) return null;
  const says: Record<BlockedKind, string> = {
    script: t("其他网站的脚本：图表、动画或按钮可能不动"),
    style: t("其他网站的样式：版式可能会乱"),
    font: t("其他网站的字体：会换成普通字体"),
    image: t("没有放进文件里的图片：不会显示"),
    media: t("视频和声音：不能播放"),
    frame: t("嵌入的其他网页，比如地图和视频：不会显示"),
    form: t("表单：读者填了也提交不了"),
    request: t("打开时才从网上读取的数据：读不到"),
    storage: t("保存在读者浏览器里的内容：存不了，用到它的功能可能不动"),
  };
  return (
    <div role="status" className="note-warn">
      {t("这个网页用到了 Allpage 不允许的内容，发布后这些部分不会正常工作：")}
      <ul className="mt-1 list-disc space-y-1 pl-5 font-normal">
        {blocked.map((b) => <li key={b.kind}>{says[b.kind]}{b.from.length > 0 && <span className="break-words text-muted"> ({b.from.join(lang === "zh" ? "、" : ", ")})</span>}</li>)}
      </ul>
      <p className="mt-1 font-normal">{t("可以让你的 AI 把样式、脚本和图片都写进同一个 HTML 文件，再重新粘贴。")}</p>
    </div>
  );
}
