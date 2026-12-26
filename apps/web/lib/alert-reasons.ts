import { WRONG_ADDRESS } from "@/lib/webhook";

/** An alert that was over the hour's limit. */
export const TOO_MANY = "too-many";
/** A repeat opening within the company's merge window. */
export const MERGED = "merged";
/** An alert's place in the hour, until its channels have answered. */
export const NOT_FINISHED = "not finished";

/** Every reason an alert's record may give, both when it is written and when it is read: these words, and CODES. */
export const KNOWN_WORDS = [TOO_MANY, MERGED, NOT_FINISHED, WRONG_ADDRESS, "timed out", "no answer", "no connection", "not configured"];
/** What sendEmail and postRobot add of a service's status or error code. */
const CODES = [/^errcode (-?\d{1,10}|\?)$/, /^HTTP \d{3}( [a-z_]{1,40})?$/, /^no connection \([A-Z][A-Z0-9_]{1,40}\)$/];

const UNKNOWN = "unknown";

/** The reason if it is a known one, else UNKNOWN. */
export const alertReason = (why: string) => (KNOWN_WORDS.includes(why) || CODES.some((code) => code.test(why)) ? why : UNKNOWN);
/** As alertReason, for reading: null when there is nothing to say but that it failed. */
export const shownReason = (why: string | null) => (why === null || alertReason(why) === UNKNOWN ? null : why);
