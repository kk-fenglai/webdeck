/** An alert that was over the hour's limit. */
export const TOO_MANY = "too-many";
/** A repeat opening within the company's merge window. */
export const MERGED = "merged";
/** An alert's place in the hour, until its channels have answered. */
export const NOT_FINISHED = "not finished";

/**
 * Every reason an alert's record may give, both when it is written and when it is read: notify.ts's own words above, and
 * what sendEmail and postRobot say. [0-9], not \d: PostgreSQL reads \d as the digits of every script.
 */
export const KNOWN =
  /^(too-many|merged|not finished|robot\.address|not configured|timed out|no answer|no connection( \([A-Z][A-Z0-9_]{1,40}\))?|errcode (-?[0-9]{1,10}|\?)|HTTP [0-9]{3}( [a-z_]{1,40})?)$/;

/** Recorded in place of any other reason. */
export const UNKNOWN = "unknown";

export const alertReason = (why: string) => (KNOWN.test(why) ? why : UNKNOWN);
/** For the page: null when there is nothing to say but that it failed. */
export const shownReason = (why: string | null) => (why !== null && KNOWN.test(why) ? why : null);
