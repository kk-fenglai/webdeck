// The outside pictures of slides that are being printed. The server fetches them, from public addresses only, so the
// browser that prints has no need of the network.
import { fetchPublic, type FetchOptions } from "@/lib/net/public-fetch";
import type { PictureLoader } from "./pdf";

const EACH_BYTES = 10 * 1024 * 1024;
const ALL_BYTES = 40 * 1024 * 1024;
/** From the first picture asked for: starting the browser can take long. As long as renderPdf waits for the page (LOAD_MS), so a slow picture is not given up while there is still time for it. */
const WAIT_MS = 20_000;
const AT_ONCE = 6;

/** A loader for one export: a few pictures at a time, all within one time limit and one size limit. `opts` is for tests. */
export function pictureLoader(opts: Partial<FetchOptions> = {}): PictureLoader {
  let until = 0;
  const lanes: Promise<unknown>[] = Array.from({ length: AT_ONCE }, () => Promise.resolve());
  let next = 0;
  let left = ALL_BYTES;
  const load: PictureLoader = async (url) => {
    const timeoutMs = until - Date.now();
    if (timeoutMs <= 0 || left <= 0) return null;
    try {
      const r = await fetchPublic(url, { ...opts, maxBytes: Math.min(EACH_BYTES, left), timeoutMs });
      if (r.status !== 200) return null;
      left -= r.data.byteLength;
      return { data: r.data, type: r.contentType };
    } catch {
      return null;
    }
  };
  return (url) => {
    until ||= Date.now() + (opts.timeoutMs ?? WAIT_MS);
    const lane = next++ % AT_ONCE;
    const got = lanes[lane].then(() => load(url));
    lanes[lane] = got;
    return got;
  };
}
