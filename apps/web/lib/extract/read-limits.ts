// What reading one uploaded file may take. Every time that counts toward a request's maxDuration is here:
// read-limits.test.ts adds them up and compares the sum with the routes.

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
  /** One file is read at a time. The next waits this long at most. */
  waitMs: 90_000,
  /** From starting the process to its last word. */
  readMs: 40_000,
};
export type ReadLimits = typeof READ_LIMITS;

/** Cells kept of one workbook, all its sheets together. */
export const MAX_CELLS = 50_000;

/** For all the pictures of one file: the upload request waits for them. */
export const PICTURES_MS = 90_000;
/** Kept free in an upload request for receiving the file before it is read, and for storing it and what was read. */
export const AROUND_MS = 80_000;
