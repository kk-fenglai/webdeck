import type { SendEnds } from "@/lib/email";
import { codeOf, NEVER_CONNECTED, neverConnected, whyNoAnswer } from "@/lib/errors";
import { fetchWithin } from "@/lib/net/fetch-within";

/** A person waits for the test message. Not sent again after it: the group may have got the alert. */
const ANSWER_WITHIN_MS = 10_000;

/** The word people are told to make their DingTalk robot ask for: DingTalk drops a message that has none of a robot's words. */
export const ROBOT_KEYWORD = "Allpage";

/**
 * Posts an alert to a WeCom or DingTalk robot. Why it failed is only a status or an error code: the address holds the robot's
 * key, and both a failed fetch and the service's own message can quote it.
 */
export async function postWebhook<T>(url: string, body: unknown, ends: SendEnds<T>): Promise<T> {
  const [end, why] = await askRobot(url, body);
  return ends[end](why);
}

async function askRobot(url: string, body: unknown): Promise<[end: keyof SendEnds<unknown>, why: string]> {
  try {
    return await fetchWithin(ANSWER_WITHIN_MS, url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, async (r) => {
      // as with mail, only a 4xx says it was not taken: a 5xx can come from a gateway in front of the robot
      if (!r.ok) return [r.status >= 400 && r.status < 500 ? "notSent" : "unsure", `HTTP ${r.status}`];
      const errcode = errcodeIn(await r.text());
      return errcode ? ["notSent", `errcode ${codeOf(errcode) ?? "?"}`] : ["sent", ""];
    });
  } catch (e) {
    return [neverConnected(e) ? "notSent" : "unsure", whyNoAnswer(e)];
  }
}

function errcodeIn(answer: string): unknown {
  try { return (JSON.parse(answer) as { errcode?: unknown } | null)?.errcode; } catch { return undefined; }
}

/** Why a test message was not sent, as far as the page's address may say it: anyone can write an address. */
const NOT_SENT = new RegExp(`^(HTTP 4\\d\\d|errcode (-?\\d{1,10}|\\?)|no connection \\((${NEVER_CONNECTED.join("|")})\\))$`);
export const testCode = (why: string) => (NOT_SENT.test(why) ? why : "errcode ?");

/** What the account page says about the test message its address speaks of; nothing for an address WebDeck did not make. */
export function testNote(test: string | undefined, t: (zh: string) => string): string | null {
  if (test === "ok") return t("测试消息已发出，去群里看看。");
  if (test === "unsure") return t("不确定有没有发到群里，请先去群里看看。");
  return test && NOT_SENT.test(test) ? `${t("发送失败")}: ${test}` : null;
}
