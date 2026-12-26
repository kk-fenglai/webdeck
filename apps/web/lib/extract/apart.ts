// Reads an uploaded file in a process of its own, one file at a time, within the limits of read-limits.ts. A file over a
// limit is refused with the reason. The process gets the bytes and a clean environment: it cannot see the site's
// settings, open other files, write, or start anything.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { logFailure, withCode } from "@/lib/errors";
import { msg, type Message } from "@/lib/i18n/errors";
import { Answer, type Outcome } from "./answer";
import { extOf, isKnownExt } from "./formats";
import { READ_LIMITS, type ReadLimits } from "./read-limits";
import type { Order } from "./reader";
import { OverLimit, pictureOrPdf, unsupported } from "./sniff";
import { extractContent, UnreadableFile, type Content } from "./text";

/**
 * Why a file was given up. "unstarted": the reading program never said that it is ready, which is the site's own trouble.
 * "broken": it was ready, and then ended early or answered with something that does not fit.
 */
type Stopped = "memory" | "opened" | "parts" | "time" | "queue" | "unstarted" | "broken";
const SAID: Record<Stopped, Message> = {
  memory: msg("file.tooMuch"), opened: msg("file.tooMuch"), parts: msg("file.tooMuch"),
  time: msg("file.tooSlow"), queue: msg("file.readersBusy"), unstarted: msg("file.notStarted"), broken: msg("file.unopened"),
};

/** Built by scripts/build-reader.mjs; next.config.ts ships it with the routes that read files. */
export const READER = ".reader/reader.cjs";
type Options = { limits?: ReadLimits; reader?: string };

/**
 * extractContent for what people upload. Pictures are only looked at and PDFs have their own way, so these two are
 * read here. Throws UnreadableFile with a reason for the person who uploaded the file.
 */
export async function readApart(data: Uint8Array, name: string, { limits = READ_LIMITS, reader = join(/* turbopackIgnore: true */ process.cwd(), READER) }: Options = {}): Promise<Content> {
  if (pictureOrPdf(data)) return extractContent(data, name);
  const got = await inTurn(limits.waitMs, () => run(data, name, limits, reader));
  if (typeof got !== "string") {
    if ("content" in got) return got.content;
    if ("refused" in got) throw new UnreadableFile(got.refused);
    if ("unsupported" in got) throw unsupported(name);
  }
  const why = typeof got === "string" ? got : got.over;
  const ext = extOf(name);
  logFailure("file not read", withCode(new Error("given up"), why), { format: isKnownExt(ext) ? ext : "other", bytes: data.byteLength });
  throw new UnreadableFile(SAID[why]);
}

declare global { var __webdeck_reading: { busy: boolean; waiting: (() => void)[] } | undefined }
/** Kept on globalThis: the routes of one server may each have their own copy of this module. */
const line = globalThis.__webdeck_reading ?? (globalThis.__webdeck_reading = { busy: false, waiting: [] });

async function inTurn<T>(waitMs: number, work: () => Promise<T>): Promise<T | "queue"> {
  if (line.busy) {
    const mine = await new Promise<boolean>((done) => {
      const go = () => { clearTimeout(timer); done(true); };
      const timer = setTimeout(() => { line.waiting.splice(line.waiting.indexOf(go), 1); done(false); }, waitMs);
      line.waiting.push(go);
    });
    if (!mine) return "queue";
  }
  line.busy = true;
  try {
    return await work();
  } finally {
    const next = line.waiting.shift();
    if (next) next(); else line.busy = false;
  }
}

/** Null when there is no process: Node throws for some reasons, and for others gives a child without a pid, perhaps without pipes. */
function start(limits: ReadLimits, reader: string) {
  try {
    const child = spawn(process.execPath, [`--max-old-space-size=${limits.heapMb}`, "--permission", `--allow-fs-read=${reader}`, reader], {
      // dates in a spreadsheet are written out in the server's time zone
      env: { ...(process.env.PATH && { PATH: process.env.PATH }), ...(process.env.TZ && { TZ: process.env.TZ }) } as unknown as NodeJS.ProcessEnv,
      // what it prints as an error can quote the file
      stdio: ["pipe", "pipe", "ignore"],
    });
    child.on("error", () => {}); // the missing pid or "close" says it too
    return child.pid === undefined ? null : child;
  } catch {
    return null;
  }
}

/** Resolves once the process has ended, whatever ended it, or could not be started. */
function run(data: Uint8Array, name: string, limits: ReadLimits, reader: string): Promise<Outcome | Stopped> {
  return new Promise((done) => {
    const child = start(limits, reader);
    if (!child) return done("unstarted");
    let stopped: Stopped | null = null;
    const stop = (why: Stopped) => { stopped ??= why; child.kill("SIGKILL"); };
    const answer = new Answer(limits.answerBytes);
    const look = setInterval(() => { if (memoryOf(child.pid) > limits.memoryMb - limits.marginMb) stop("memory"); }, limits.lookEveryMs);
    const late = setTimeout(stop, limits.readMs, "time");
    const end = (result: Outcome | Stopped) => { clearInterval(look); clearTimeout(late); done(result); };

    child.on("close", (code, signal) => {
      if (!answer.ready) return end("unstarted");
      if (stopped) return end(stopped);
      // how a process ends that has used up its memory
      if (signal === "SIGABRT" || signal === "SIGKILL" || code === 134) return end("memory");
      end(code === 0 && answer.outcome ? answer.outcome : "broken");
    });
    // after a busy moment the timers run before what has arrived is read, and that it was ready still counts
    child.stdout.on("data", (chunk: Buffer) => { if (!stopped || !answer.ready) try { answer.push(chunk); } catch (e) { stop(e instanceof OverLimit ? e.over : "broken"); } });
    child.stdin.on("error", () => {}); // it ended before it had the whole file; "close" says why
    const order: Order = { name: `file.${extOf(name)}`, bytes: data.byteLength, limits: { openedBytes: limits.openedBytes, parts: limits.parts } };
    child.stdin.write(`${JSON.stringify(order)}\n`);
    child.stdin.end(data);
  });
}

/** In MB. 0 where the system does not tell (it is Linux that has /proc): there only the heap limit holds. */
function memoryOf(pid: number | undefined): number {
  try {
    return Number(/^VmRSS:\s+(\d+) kB/m.exec(readFileSync(`/proc/${pid}/status`, "latin1"))?.[1] ?? 0) / 1024;
  } catch {
    return 0;
  }
}
