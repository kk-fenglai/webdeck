// Which errors a person may read, and what the server log gets about the others. Imported by browser code too.

/**
 * An error whose message was written for the person using WebDeck, so it is shown to them as it is. Every other error is
 * unexpected: its message can quote SQL, page content or what was asked for, so nobody reads it and no log or record keeps it.
 */
export class UserError extends Error {}

/** The connection broke while a finished transaction was being committed: the database may or may not have kept it. */
export class CommitUnknown extends Error {
  name = "CommitUnknown"; // a production build shortens class names
  constructor(cause: unknown) { super("the commit was not confirmed", { cause }); }
}

/** A code or a type name, unless a sentence was put there. */
export const codeOf = (v: unknown) => (typeof v === "number" || (typeof v === "string" && /^[\w.-]{1,60}$/.test(v)) ? v : undefined);
const identifier = (v: unknown) => (typeof v === "string" && /^[A-Za-z_][\w$]{0,62}$/.test(v) ? v : undefined);

type Fields = Record<string, unknown>;

/** Why a service could not be reached, as a code an administrator can look up: a failed fetch can quote the whole address. */
export function noConnection(e: unknown): string {
  const code = chain(e).map((x) => codeOf(x.code)).find((c) => c !== undefined);
  return code === undefined ? "no connection" : `no connection (${code})`;
}

/** The error and what caused it, outermost first. */
function chain(e: unknown): Fields[] {
  const out: Fields[] = [];
  for (let x = e; x && typeof x === "object" && out.length < 5; x = (x as Fields).cause) out.push(x as Fields);
  return out;
}

/** What the database server itself reported; drivers mark it with a severity. */
const fromDatabase = (e: unknown) => chain(e).find((x) => "severity" in x && typeof x.code === "string" && /^[0-9A-Z]{5}$/.test(x.code));
export const sqlState = (e: unknown) => fromDatabase(e)?.code as string | undefined;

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
export function errorFields(e: unknown): Fields {
  const [top, ...causes] = chain(e);
  const database = fromDatabase(e);
  const type = top?.constructor?.name ?? typeof e;
  const name = codeOf(top?.name);
  return {
    error: type, name: name === type || name === "Error" ? undefined : name,
    http: codeOf((top?.$metadata as Fields | undefined)?.httpStatusCode), code: codeOf(top?.code),
    ...(database
      ? { sqlstate: database.code, table: identifier(database.table), constraint: identifier(database.constraint) }
      : { cause: causes.map((c) => codeOf(c.code)).find((c) => c !== undefined) }),
    stack: frames(top),
  };
}

/** One log line for a failed step: `at` says which step and which page. */
export const failureLog = (e: unknown, at: Fields = {}): string =>
  JSON.stringify({ ...at, ...errorFields(e), ...(e instanceof UserError ? { said: e.message } : {}) });

/**
 * Makes errors of this class print as errorFields wherever they are logged, also by Next.js, which logs every error nobody caught.
 * They get `name` too, since a production build shortens the class name.
 */
export function printWithoutContent(errorClass: { prototype: object }, name: string) {
  Object.defineProperty(errorClass.prototype, "name", { configurable: true, writable: true, value: name });
  Object.defineProperty(errorClass.prototype, Symbol.for("nodejs.util.inspect.custom"), {
    configurable: true, value(this: unknown) { return `database error ${JSON.stringify(errorFields(this))}`; },
  });
}

/** What the person reads about a failure: the error's own words when they were written for them, else `fallback`, and then the log gets the rest. */
export function describeFailure(e: unknown, fallback: string, at: { stage: string } & Fields): string {
  if (e instanceof UserError) return e.message;
  console.error("[webdeck] failed", failureLog(e, at));
  return fallback;
}

export const SAVE_FAILED = "这次没有保存，原来的内容没有变。请再试一次；如果一直这样，请联系网站管理员";
export const SAVE_UNKNOWN = "保存时和数据库的连接断了，不能确定这次有没有保存。请刷新页面看一看，内容没有变就再试一次；如果一直这样，请联系网站管理员";
/** Follows "读取失败：". */
export const READ_FAILED = "WebDeck 没能读完它，请再试一次；如果一直这样，请联系网站管理员";

/** What the person reads when a turn could not be saved. A save is one transaction, so a failed one left everything as it was. */
export const describeSaveError = (e: unknown, at: Fields): string =>
  e instanceof UserError ? `没有保存：${e.message}` : describeFailure(e, e instanceof CommitUnknown ? SAVE_UNKNOWN : SAVE_FAILED, { stage: "save", ...at });
