// What reading one uploaded file may take. Every time that counts toward a request's maxDuration is here:
// read-limits.test.ts adds them up and compares the sum with the routes.
import type { Begin } from "./turn";

const MB = 1024 * 1024;

export const READ_LIMITS = {
  /** The reading process is stopped `marginMb` before this, because it goes on growing between two looks. */
  memoryMb: 1300,
  marginMb: 100,
  /** What Node may use of it for objects and strings. */
  heapMb: 1000,
  lookEveryMs: 50,
  /** A zip file once it is unpacked: all its parts together, and how many there are. */
  openedBytes: 200 * MB,
  parts: 20_000,
  /** What the reading process may answer with. */
  answerBytes: 128 * MB,
  /** One file is read at a time. The next waits this long at most, and never past beginBy. */
  waitMs: 90_000,
  /** From starting the process to its last word. */
  readMs: 40_000,
};
export type ReadLimits = typeof READ_LIMITS;

/** Cells kept of one workbook, all its sheets together. */
export const MAX_CELLS = 50_000;

/** For all the pictures of one file: the upload request waits for them. */
export const PICTURES_MS = 90_000;
/**
 * How long one file may take on its way to or from the store, tries and all: 50 MB at 4.5 Mbit/s. A function that uses it
 * needs time for the rest of its work too (store-limits.test.ts).
 */
export const TRANSFER_MS = 90_000;
/** A file sent to the connector itself has to be here within this. */
export const RECEIVE_MS = 60_000;
/** Saving what was read, and answering. */
const SAVE_MS = 20_000;

/** maxDuration of the routes that take uploads. */
export const UPLOAD_MS = 300_000;
/** What may still follow once reading begins: for a file that is in the store already, and for one that is stored afterwards. */
export const AFTER_BEGIN_MS = {
  stored: READ_LIMITS.readMs + PICTURES_MS + SAVE_MS,
  sent: READ_LIMITS.readMs + PICTURES_MS + TRANSFER_MS + SAVE_MS,
};
/** The last moment to begin reading, so that the request that came in at `startedAt` can still finish and answer. */
export const beginBy = (startedAt: number, how: keyof typeof AFTER_BEGIN_MS): Begin => ({ by: startedAt + UPLOAD_MS - AFTER_BEGIN_MS[how] });
