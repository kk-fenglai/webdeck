// Files are read one at a time, in the order asked, and none is begun when the rest of its request would not fit in its time.
import { logFailure, withCode, type At } from "@/lib/errors";
import { msg } from "@/lib/i18n/errors";
import { UnreadableFile } from "./sniff";

/** `by`: the last moment to begin (beginBy in read-limits.ts). `queued`: the file has already waited behind others. */
export type Begin = { by: number; queued?: boolean };
export type Line = { busy: boolean; waiting: (() => void)[] };

/** The file was not begun and nothing of it is kept. It says that others were being read only to someone who waited for them. */
export class NotBegun extends UnreadableFile {
  constructor(queued: boolean) { super(msg(queued ? "file.readersBusy" : "read.internal")); }
}

/** Runs `work` when it is its turn in `line`. Throws NotBegun when that takes longer than `waitMs` or is after `begin.by`. */
export async function inTurn<T>(line: Line, work: (begin: Begin) => Promise<T>, begin: Begin = { by: Infinity }, waitMs = Infinity, file: Pick<At, "format" | "bytes"> = {}): Promise<T> {
  let queued = !!begin.queued;
  const late = () => {
    logFailure("file not read", withCode(new Error("given up"), queued ? "queue" : "late"), file);
    return new NotBegun(queued);
  };
  if (line.busy) {
    const left = Math.min(waitMs, begin.by - Date.now());
    if (left < 0) throw late();
    queued = true;
    const mine = await new Promise<boolean>((done) => {
      const go = () => { clearTimeout(timer); done(true); };
      // a turn that comes at the last moment still counts
      const timer = left === Infinity ? undefined : setTimeout(() => { line.waiting.splice(line.waiting.indexOf(go), 1); done(false); }, left + 1);
      line.waiting.push(go);
    });
    if (!mine) throw late();
  }
  line.busy = true;
  try {
    if (Date.now() > begin.by) throw late();
    return await work({ ...begin, queued });
  } finally {
    const next = line.waiting.shift();
    if (next) next(); else line.busy = false;
  }
}
