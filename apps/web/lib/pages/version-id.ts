/** What a save by hand does to the version `base`: the run that read `was` there reads `text`. */
export type Change = { base: string; run: number; was: string; text: string };

/**
 * The id of the version that `change` makes, whose HTML has the htmlMark `mark`. The server gives this id, and the studio
 * works it out again to know its own save when the answer never came. No id comes twice: a page leaves `base` with the
 * save and never goes back to a version it left, since going back makes a new one.
 */
export const versionAfter = ({ base, run, was, text }: Change, mark: string) => sha256(JSON.stringify([base, run, was, text, mark]));

const PRIMES = Array.from({ length: 312 }, (_, n) => n).filter((n) => n > 1 && !Array.from({ length: n }, (_, d) => d).some((d) => d > 1 && n % d === 0));
const fraction = (x: number) => ((x % 1) * 2 ** 32) | 0;
const START = PRIMES.slice(0, 8).map((p) => fraction(Math.sqrt(p))), ROUND = PRIMES.map((p) => fraction(Math.cbrt(p)));
const turned = (x: number, by: number) => (x >>> by) | (x << (32 - by));

/** SHA-256 in hex. The browser's own is missing where the site is opened without https. */
export function sha256(text: string): string {
  const bytes = new TextEncoder().encode(text), length = Math.ceil((bytes.length + 9) / 64) * 64;
  const data = new DataView(new ArrayBuffer(length));
  bytes.forEach((b, i) => data.setUint8(i, b));
  data.setUint8(bytes.length, 0x80);
  data.setBigUint64(length - 8, BigInt(bytes.length) * BigInt(8));
  let state = START;
  for (let at = 0; at < length; at += 64) {
    const w = Array.from({ length: 16 }, (_, i) => data.getInt32(at + i * 4));
    let [a, b, c, d, e, f, g, h] = state;
    for (let i = 0; i < 64; i++) {
      if (i > 15) {
        const x = w[i - 15], y = w[i - 2];
        w[i] = (w[i - 16] + (turned(x, 7) ^ turned(x, 18) ^ (x >>> 3)) + w[i - 7] + (turned(y, 17) ^ turned(y, 19) ^ (y >>> 10))) | 0;
      }
      const one = (h + (turned(e, 6) ^ turned(e, 11) ^ turned(e, 25)) + ((e & f) ^ (~e & g)) + ROUND[i] + w[i]) | 0;
      const two = ((turned(a, 2) ^ turned(a, 13) ^ turned(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      [h, g, f, e, d, c, b, a] = [g, f, e, (d + one) | 0, c, b, a, (one + two) | 0];
    }
    state = [a, b, c, d, e, f, g, h].map((x, i) => (x + state[i]) | 0);
  }
  return state.map((x) => (x >>> 0).toString(16).padStart(8, "0")).join("");
}
