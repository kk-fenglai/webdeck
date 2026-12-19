import { desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { deckVersions, pageResponses, type publications } from "@/lib/db/schema";
import { describeAnswers, parseQuestions, tally } from "@/lib/pages/survey";
import { getI18n } from "@/lib/i18n/server";
import { Empty, Stat } from "@/app/(studio)/slides/[id]/analytics-panel";

const MAX_ROWS = 2000;

/**
 * The page studio's "回答" panel: for each question of the published version, how many people picked each option
 * (each name's latest submission), then every submission, newest first.
 */
export async function PageAnswersPanel({ deckId, pub }: { deckId: string; pub: typeof publications.$inferSelect | null }) {
  const { t, fmtDate } = await getI18n();
  if (!pub) return <div className="px-4"><Empty title={t("发布后这里会显示回答")}>{t("页面里有单选或多选题时，读者填上名字就能提交回答。")}</Empty></div>;
  const [[version], rows] = await Promise.all([
    db.select({ html: deckVersions.html }).from(deckVersions).where(eq(deckVersions.id, pub.versionId)).limit(1),
    db.select({ id: pageResponses.id, name: pageResponses.name, answers: pageResponses.answers, createdAt: pageResponses.createdAt })
      .from(pageResponses).where(eq(pageResponses.deckId, deckId)).orderBy(desc(pageResponses.createdAt)).limit(MAX_ROWS),
  ]);
  const questions = parseQuestions(version?.html ?? "");
  const noQuestions = <Empty title={t("发布的页面里没有问题")}>{t("让 AI 在页面里加几个单选或多选题，再发布一次，读者就能回答。")}</Empty>;
  if (!rows.length) {
    return <div className="px-4">{questions.length ? <Empty title={t("还没有人回答")}>{t("把链接发出去之后回来看。同一个名字再次提交时，按最新一次计算。")}</Empty> : noQuestions}</div>;
  }
  const counted = tally(questions, rows);
  return (
    <div className="space-y-6 px-4 pb-4 text-sm">
      <div className="grid grid-cols-2 gap-x-4">
        <Stat value={counted.people} label={t("回答人数")} />
        <Stat value={rows.length} label={t("提交次数")} />
      </div>
      {!questions.length && noQuestions}
      {counted.questions.map(({ question, respondents, options }) => (
        <section key={question.id}>
          <div className="break-words font-semibold">{question.text || question.id}</div>
          <div className="mt-0.5 text-xs text-muted">
            {t(question.multiple ? "多选" : "单选")} · {t("{n} 人回答", { n: respondents })}
          </div>
          <ul className="mt-2 space-y-2">
            {options.map((o) => (
              <li key={o.value}>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 break-words">{o.label}</span>
                  <span className="shrink-0 font-semibold tabular-nums">{o.count}</span>
                </div>
                <div className="bar mt-1"><i style={{ width: `${respondents ? (o.count / respondents) * 100 : 0}%` }} /></div>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <section>
        <div className="label mb-2">{t("提交记录")}</div>
        <ul className="divide-y divide-line">
          {rows.map((r) => (
            <li key={r.id} className="py-2">
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate font-semibold">{r.name}</span>
                <span className="shrink-0 text-xs tabular-nums text-muted">{fmtDate(r.createdAt)}</span>
              </div>
              <dl className="mt-1 space-y-1 text-xs">
                {describeAnswers(questions, r.answers).map((a) => (
                  <div key={a.id} className="break-words">
                    <dt className="text-muted">{a.text}</dt>
                    <dd>{a.labels.join(" · ")}</dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
