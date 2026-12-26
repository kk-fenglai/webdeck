import type { SendEnds } from "@/lib/email";
import { codeOf, NEVER_CONNECTED, neverConnected, whyNoAnswer } from "@/lib/errors";
import { robotText, type RobotText } from "@/lib/markup";
import { fetchWithin } from "@/lib/net/fetch-within";

/** A person waits for the test message. Not sent again after it: the group may have got the alert. */
const ANSWER_WITHIN_MS = 10_000;

const HOSTS = { wecom: "qyapi.weixin.qq.com", dingtalk: "oapi.dingtalk.com" };
type Robot = keyof typeof HOSTS;
export const isRobot = (type: string): type is Robot => Object.hasOwn(HOSTS, type);

/** The address if it is one of this service's own, else null: the server sends to no other. Asked when one is added and before every message, since older ones were stored unchecked. */
export function robotAddress(type: string, address: string): string | null {
  if (!isRobot(type) || !URL.canParse(address)) return null;
  const u = new URL(address);
  return u.protocol === "https:" && u.hostname === HOSTS[type] && !u.port && !u.username && !u.password ? u.href : null;
}

const NAMES: Record<Robot, string> = { wecom: "企业微信", dingtalk: "钉钉" };
/** What the record of an alert says of a robot: the service's name only. Its address holds the robot's key. */
export const robotTarget = (type: string) => (isRobot(type) ? NAMES[type] : "群机器人");

/** The word people are told to make their DingTalk robot ask for: DingTalk drops a message that has none of a robot's words. */
export const ROBOT_KEYWORD = "Allpage";
export const TEST_TITLE = `${ROBOT_KEYWORD} 测试消息`;

/** Why nothing was sent to a stored address that robotAddress refuses. Also the code of the sentence people read (lib/i18n/errors.ts). */
export const WRONG_ADDRESS = "robot.address";

/** DingTalk's answer when a robot's security settings refuse a message: its keywords, a signature or the sender's address. https://open.dingtalk.com/document/development/custom-robots-send-group-messages */
const DINGTALK_REFUSED = "errcode 310000";

/** The sentence (lib/i18n/errors.ts) that tells people what to change when a robot got nothing for this reason. Null when all there is to say is the code. */
export const robotReason = (type: string, why: string | null) =>
  why === WRONG_ADDRESS ? WRONG_ADDRESS : type === "dingtalk" && why === DINGTALK_REFUSED ? "robot.refused" : null;

/** Who may test and remove a robot: whoever added it for themselves, and admins. */
export const mayManageRobot = (c: { userId: string | null }, m: { user: { id: string }; member: { role: string } }) => c.userId === m.user.id || m.member.role === "admin";

/**
 * Posts a message to a WeCom or DingTalk robot, its title as the first line; DingTalk's gets the keyword here. Why it failed is only a status or an error code: the address holds the robot's
 * key, and both a failed fetch and the service's own message can quote it.
 */
export async function postRobot<T>(type: string, address: string, { title, body }: { title: string; body: RobotText }, ends: SendEnds<T>): Promise<T> {
  const url = robotAddress(type, address);
  if (!url) return ends.notSent(WRONG_ADDRESS);
  const named = robotText`${title === TEST_TITLE ? title : `${ROBOT_KEYWORD} 提醒：${title}`}`;
  const markdown = type === "wecom" ? { content: robotText`**${title}**\n${body}`.source } : { title: named.source, text: robotText`### ${named}\n\n${body}`.source };
  const [end, why] = await askRobot(url, { msgtype: "markdown", markdown });
  return ends[end](why);
}

async function askRobot(url: string, body: unknown): Promise<[end: keyof SendEnds<unknown>, why: string]> {
  try {
    return await fetchWithin(ANSWER_WITHIN_MS, url, { method: "POST", redirect: "manual", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, async (r) => {
      // as with mail, a 4xx says it was not taken, and so does a redirect, which is not followed: a 5xx can come from a gateway in front of the robot
      if (!r.ok) return [r.status >= 300 && r.status < 500 ? "notSent" : "unsure", `HTTP ${r.status}`];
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
const NOT_SENT = new RegExp(`^(HTTP [34]\\d\\d|errcode (-?\\d{1,10}|\\?)|no connection \\((${NEVER_CONNECTED.join("|")})\\))$`);
export const testCode = (why: string) => (NOT_SENT.test(why) ? why : "errcode ?");

/** What the account page says about the test message its address speaks of; nothing for an address Allpage did not make. */
export function testNote(test: string | undefined, t: (zh: string) => string): string | null {
  if (test === "ok") return t("测试消息已发出，去群里看看。");
  if (test === "unsure") return t("不确定有没有发到群里，请先去群里看看。");
  return test && NOT_SENT.test(test) ? `${t("发送失败")}: ${test}` : null;
}
