import { sentence } from "@/lib/i18n/errors";
import type { ActionResult } from "@/app/(admin)/slides/actions";
import { FILES_GO } from "@/lib/slides/files-go";
import type { Lang, T } from "@/lib/i18n/core";

/** Asks, then deletes a whole project with `run`, which redirects when it is done. The one way to delete a project on screen: it says what goes with it. */
export async function deleteProject({ t, lang, question, run }: { t: T; lang: Lang; question: string; run: () => Promise<ActionResult<null>> }): Promise<void> {
  if (!window.confirm(`${question}\n\n${t(FILES_GO)}`)) return;
  try {
    const r = await run();
    if (!r.ok) window.alert(sentence(lang, r.error));
  } catch (e) {
    if (e && typeof e === "object" && "digest" in e) throw e; // the success redirect
    window.alert(t("删除失败，请重试"));
  }
}
