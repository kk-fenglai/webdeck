// Which errors a person may read, and what the server log gets about the others. Imported by browser code too.
import { msg, type Message } from "./i18n/errors";

/**
 * An error with a reason for the person using Allpage, `said`, which becomes a sentence where they read it. Every other
 * error is unexpected: its message can quote SQL, page content or what was asked for, so nobody reads it and no log or record keeps it.
 */
export class UserError extends Error {
  constructor(readonly said: Message, options?: ErrorOptions) { super(said.code, options); }
}

/** A finished transaction was being committed and the database never said whether it did: it may or may not have kept it. */
export class CommitUnknown extends UserError {
  name = "CommitUnknown"; // a production build shortens class names
  constructor(cause: unknown, said: Message = msg("save.unknown")) { super(said, { cause }); }
}

/** Whether something was turned down for a reason the person can read, which also says that nothing was saved. */
export const turnedDown = (e: unknown): e is UserError => e instanceof UserError && !(e instanceof CommitUnknown);

/**
 * For what one transaction threw. Nothing of it was kept, so the person reads `said`, unless the error has a reason of its
 * own or nobody knows: then `unsure`.
 */
export const notSaved = (said: Message, unsure?: Message) => (e: unknown): never => {
  if (e instanceof CommitUnknown) throw new CommitUnknown(e.cause, unsure);
  throw e instanceof UserError ? e : new UserError(describeFailure(e, said, { stage: "save" }), { cause: e });
};

/** A code or a type name, unless a sentence was put there. */
export const codeOf = (v: unknown) => (typeof v === "number" || (typeof v === "string" && /^[\w.-]{1,60}$/.test(v)) ? v : undefined);
const identifier = (v: unknown) => (typeof v === "string" && /^[A-Za-z_][\w$]{0,62}$/.test(v) ? v : undefined);

type Fields = Record<string, unknown>;

/** The connection was there and broke: the service may have done what it was asked. */
const BROKEN_OFF = new Set<unknown>(["UND_ERR_SOCKET", "ECONNRESET", "EPIPE"]);

/** There never was a connection, so the service was asked nothing: no such address, or nobody there takes one. */
export const NEVER_CONNECTED = ["ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND", "EAI_AGAIN", "ERR_INVALID_URL"];
export const neverConnected = (e: unknown) => NEVER_CONNECTED.includes(String(firstCode(chain(e))));

/** Why a request got no answer, as a state or a code an administrator can look up: a failed fetch can quote the whole address. */
export function whyNoAnswer(e: unknown): string {
  const causes = chain(e);
  const code = firstCode(causes);
  // fetch gives up connecting after 10 s by itself, which can come first
  if (code === "UND_ERR_CONNECT_TIMEOUT" || causes.some((x) => x.name === "TimeoutError")) return "timed out";
  if (BROKEN_OFF.has(code)) return "no answer";
  return code === undefined ? "no connection" : `no connection (${code})`;
}

/** The error and what caused it, outermost first. Auth.js keeps the error it wraps in `cause.err`. */
function chain(e: unknown): Fields[] {
  const out: Fields[] = [];
  for (let x = e; x && typeof x === "object" && out.length < 6; x = (x as Fields).cause ?? (x as Fields).err) out.push(x as Fields);
  return out;
}

const firstCode = (causes: Fields[]) => causes.map((x) => codeOf(x.code)).find((c) => c !== undefined);

/** What the database server itself reported; drivers mark it with a severity. */
const fromDatabase = (e: unknown) => chain(e).find((x) => "severity" in x && typeof x.code === "string" && /^[0-9A-Z]{5}$/.test(x.code));
export const sqlState = (e: unknown) => fromDatabase(e)?.code as string | undefined;
/** Whether a write failed because this unique constraint already holds the value. */
export const alreadyTaken = (e: unknown, constraint: string) => sqlState(e) === "23505" && fromDatabase(e)?.constraint === constraint;
/** Whether a write failed because what this foreign key points to is not there. */
export const pointsNowhere = (e: unknown, constraint: string) => sqlState(e) === "23503" && fromDatabase(e)?.constraint === constraint;
/** Whether a single database write was certainly refused before committing (never connected, or a SQLSTATE other than 08/57/40003). */
export const writeRefused = (e: unknown) => neverConnected(e) || (sqlState(e) !== undefined && !/^(08|57|40003)/.test(sqlState(e)!));

/** Where the error was thrown: the frames after its message, which stands at the top of the stack and can have many lines. */
function frames(e: Fields | undefined): string[] | undefined {
  if (typeof e?.stack !== "string") return undefined;
  const at = e.stack.indexOf(String(e.message));
  if (at < 0) return undefined;
  const all = e.stack.slice(at + String(e.message).length).split("\n").filter((l) => /^\s+at (?:.+ \()?\S+:\d+:\d+\)?$/.test(l)).map((l) => l.trim());
  const own = all.filter((l) => !/node_modules|\bnode:/.test(l));
  return (own.length ? own : all).slice(0, 5);
}

/** What may be logged about an error: its type, codes, the database's own names and where it was thrown. Never its message. */
function errorFields(e: unknown): Fields {
  const [top, ...causes] = chain(e);
  const database = fromDatabase(e);
  const error = top?.constructor?.name ?? typeof e;
  const name = codeOf(top?.name);
  return {
    error, name: name === error || name === "Error" ? undefined : name, type: codeOf(top?.type),
    http: codeOf((top?.$metadata as Fields | undefined)?.httpStatusCode), code: codeOf(top?.code),
    ...(database
      ? { sqlstate: database.code, table: identifier(database.table), constraint: identifier(database.constraint) }
      : { cause: firstCode(causes) }),
    // an error of Auth.js stands where it was wrapped; what it wraps stands where it happened
    stack: frames((top?.cause as Fields | undefined)?.err as Fields | undefined) ?? frames(top),
  };
}

/** What a log line says failed. A closed list, so no text made at run time fits; a new place to log from adds its own. */
type Step =
  | "account alert" | "account alert mail" | "AI call failed" | "AI call without a cost" | "AI state" | "AI is unavailable: OPENAI_API_KEY is not set" | "AI is unavailable: the provider rejected OPENAI_API_KEY (HTTP 401)"
  | "chat turn" | "close database connection" | "close pool" | "commit not confirmed" | "connections sweep" | "confirmation to the new sign-in address" | "connector" | "connector upload" | "database connection" | "delete stored file" | "failed" | "file not read" | "home page sign-in" | "invite mail" | "invite refused" | "language" | "logRun"
  | "mail is not configured: RESEND_API_KEY is not set" | "name page" | "notice to the old sign-in address" | "notify" | "page doc" | "page image" | "password reset" | "password reset mail" | "password tries" | "pdf export"
  | "release page lock" | "record project edit" | "record project open" | "revalidate after page rename" | "sign-in" | "Stripe notice" | "Stripe payment page" | "Stripe return page" | "visit alert";

/** Where it failed: ids, names from our own code and numbers. */
export type At = {
  stage?: "connector" | "draft" | "edit" | "extract" | "image" | "import url" | "page" | "read upload" | "read url" | "rewrite" | "save" | "slides" | "slides-continue" | "slides-retry" | "translate" | "vision";
  deck?: string; publication?: string; payment?: string; file?: string; key?: string; tool?: string; kind?: string; image?: "gen" | "file";
  model?: string; provider?: string; requestId?: string; http?: number | "none" | "stream";
  ms?: number; afterMs?: number; chars?: number;
  format?: string; bytes?: number;
};
type Staged = At & { stage: NonNullable<At["stage"]> };
/** `e` with the reason as its code. The log keeps a code only when it is one word. */
export const withCode = <E extends Error>(e: E, why: string) => Object.assign(e, { code: why.replace(/[^\w.]+/g, "-") });

/** An id or a name is one word; anything else someone put in its place shows as "?". */
const oneWord = (v: unknown) => (typeof v !== "string" || /^[\w./:-]{1,80}$/.test(v) ? v : "?");

/**
 * The only way anything is written to the server log (lint-rules.config.mjs refuses `console` everywhere else): what failed,
 * where, and of the error only what errorFields picks. Without an error the step says it all.
 */
export function logFailure(step: Step, ...failure: [] | [e: unknown, at?: At]) {
  if (!failure.length) return console.error(`[webdeck] ${step}`);
  const [e, { stage, ...at } = {}] = failure;
  const where = Object.fromEntries(Object.entries(at).map(([k, v]) => [k, oneWord(v)]));
  const { http, ...fields } = errorFields(e);
  console.error(`[webdeck] ${step}`, JSON.stringify({ stage, ...where, ...fields, http: at.http ?? http, ...(e instanceof UserError ? { said: e.said.code } : {}) }));
}

/** Logs a mail that was not sent, or may not have been: `why` is what sendEmail gives, and names no address. */
export function logMail(step: Extract<Step, "account alert mail" | "confirmation to the new sign-in address" | "invite mail" | "notice to the old sign-in address" | "password reset mail">, why: string) {
  logFailure(step, withCode(new Error("not sent, or may not have been"), why));
}

/** Prints a mail nobody can send, sign-in link included, for whoever runs Allpage on their own machine. False on Vercel, whose log others can read. */
export function printMail(mail: { to: string; subject: string; body: string }): boolean {
  if (process.env.VERCEL) {
    logFailure("mail is not configured: RESEND_API_KEY is not set");
    return false;
  }
  console.log(`\n[webdeck mail → ${mail.to}] ${mail.subject}\n${mail.body}\n`);
  return true;
}

/**
 * Makes errors of this class print as errorFields wherever they are logged, also by Next.js, which logs every error nobody caught.
 * They get `name` too, since a production build shortens the class name.
 */
export function printWithoutContent(errorClass: { prototype: object }, name: string) {
  Object.defineProperty(errorClass.prototype, "name", { configurable: true, writable: true, value: name });
  Object.defineProperty(errorClass.prototype, Symbol.for("nodejs.util.inspect.custom"), {
    configurable: true, value(this: unknown) { return `${name} ${JSON.stringify(errorFields(this))}`; },
  });
}

/** What the person reads about a failure: the error's own reason when it has one for them, else `fallback`, and then the log gets the rest. */
export function describeFailure(e: unknown, fallback: Message, at: Staged): Message {
  if (e instanceof UserError) return e.said;
  logFailure("failed", e, at);
  return fallback;
}

/** Why a file or an address could not be read. */
export const describeReadError = (e: unknown, at: Staged): Message =>
  msg("read.failed", { reason: describeFailure(e, msg("read.internal"), at) });

/** What the person reads when a turn could not be saved. A save is one transaction, so a failed one left everything as it was. */
export const describeSaveError = (e: unknown, at: At): Message =>
  turnedDown(e) ? msg("save.refused", { reason: e.said }) : describeFailure(e, msg("save.failed"), { stage: "save", ...at });
