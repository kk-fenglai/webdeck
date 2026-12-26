import { NEVER_CONNECTED } from "@/lib/errors";
import type { ErrorCode } from "@/lib/i18n/errors";

/** An alert that was over the hour's limit. */
export const TOO_MANY = "too-many";
/** A repeat opening within the company's merge window. */
export const MERGED = "merged";
/** An alert's place in the hour, until its channels have answered. */
export const NOT_FINISHED = "not finished";

/** What the record says of an alert: codes of lib/i18n/errors.ts, where the words are. */
export type AlertSays = Extract<ErrorCode, `alert.${string}` | "robot.address" | "robot.refused">;

/**
 * What a service's own error means for the author. Only what its documentation settles is here; every other one says no more than "failed".
 * https://developer.work.weixin.qq.com/document/path/90313
 * https://open.dingtalk.com/document/isvapp/custom-robots-send-group-messages
 * https://resend.com/docs/api-reference/errors: validation_error is not here, since it can be about the reader's address or about the site.
 */
const SERVICE_SAYS: Record<string, Record<string, AlertSays>> = {
  wecom: {
    "93000": "robot.address", "93004": "robot.address", "93008": "robot.address",
    "-1": "alert.notSent", "45009": "alert.notSent", "45033": "alert.notSent",
  },
  dingtalk: {
    "400013": "robot.address", "400101": "robot.address", "400102": "robot.address", "400106": "robot.address",
    "310000": "robot.refused",
    "-1": "alert.notSent", "410100": "alert.notSent",
  },
  email: {
    missing_api_key: "alert.notSent", invalid_api_key: "alert.notSent", restricted_api_key: "alert.notSent", suspended_api_key: "alert.notSent",
    daily_quota_exceeded: "alert.notSent", monthly_quota_exceeded: "alert.notSent", rate_limit_exceeded: "alert.notSent", invalid_from_address: "alert.notSent",
  },
};
const serviceSays = (channel: string, error: string): AlertSays => new Map(Object.entries(SERVICE_SAYS[channel] ?? {})).get(error) ?? "alert.failed";

/**
 * Every reason an alert's record may give, as a pattern, with what it says to the author: notify.ts's own words above, and
 * what sendEmail and postRobot say. [0-9], not \d: PostgreSQL reads \d as the digits of every script.
 */
const REASONS: [pattern: string, says: AlertSays | ((channel: string, why: string) => AlertSays)][] = [
  [TOO_MANY, "alert.tooMany"],
  [MERGED, "alert.merged"],
  [NOT_FINISHED, "alert.unsure"],
  ["robot\\.address", "robot.address"],
  ["not configured", "alert.notSent"],
  ["timed out", "alert.unsure"],
  ["no answer", "alert.unsure"],
  ["no connection( \\([A-Z][A-Z0-9_]{1,40}\\))?", (_, why) => (NEVER_CONNECTED.includes(why.slice("no connection (".length, -1)) ? "alert.notSent" : "alert.unsure")],
  ["errcode (-?[0-9]{1,10}|\\?)", (channel, why) => serviceSays(channel, why.slice("errcode ".length))],
  // after a 5xx the service may have taken it
  ["HTTP [0-9]{3}( [a-z_]{1,40})?", (channel, why) => (why.startsWith("HTTP 5") ? "alert.unsure" : serviceSays(channel, why.slice("HTTP 000 ".length)))],
];
const whole = (pattern: string) => new RegExp(`^(${pattern})$`);
export const KNOWN = whole(REASONS.map(([pattern]) => pattern).join("|"));

/** Recorded in place of any other reason. */
export const UNKNOWN = "unknown";

export const alertReason = (why: string) => (KNOWN.test(why) ? why : UNKNOWN);
/** For the page: null when there is nothing to say but that it failed. */
export const shownReason = (why: string | null) => (why !== null && KNOWN.test(why) ? why : null);

/** What an author reads about an alert, or a test message, that did not go out for this reason. */
export function alertSays(channel: string, why: string | null): AlertSays {
  const says = why === null ? undefined : REASONS.find(([pattern]) => whole(pattern).test(why))?.[1];
  return typeof says === "function" ? says(channel, why!) : says ?? "alert.failed";
}
