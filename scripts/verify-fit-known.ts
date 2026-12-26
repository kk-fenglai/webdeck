// What verify-fit.ts finds too faint in the charts of the themes, and is known: whether to change it is not decided. It may not get worse.
// "3" is the contrast of the third colour of a chart, below 3; "3-4" is how far the third and the fourth are apart, below 0.1.
const OK = Infinity; // nothing known: the rule itself holds
/** The slides a number is for, in this order. */
const PLACES = ["plain", "center", "cover", "split", "cover beside a plain slide"];
const CHARTS: Record<string, Record<string, Record<"present" | "web", number[]>>> = {
  "light": {
    "3-4": { present: [0.067, 0.067, 0.067, 0.067], web: [0.067, 0.067, 0.067, 0.067, 0.067] },
  },
  "dark": {
    "4": { present: [OK, OK, OK, OK], web: [OK, 2.64, OK, OK, OK] },
  },
  "vault": {
    "1-3": { present: [OK, OK, OK, OK], web: [OK, 0.069, OK, OK, OK] },
    "3-4": { present: [0.061, 0.061, OK, 0.061], web: [0.061, OK, OK, 0.061, 0.061] },
  },
  "emerald-editorial": {
    "2-4": { present: [0.096, OK, 0.096, 0.096], web: [0.096, OK, 0.096, 0.096, 0.096] },
    "3-4": { present: [0.084, OK, 0.084, 0.084], web: [0.084, OK, 0.084, 0.084, 0.084] },
  },
  "signal": {
    "2-4": { present: [0.085, 0.048, 0.048, 0.085], web: [0.085, 0.048, 0.048, 0.085, 0.085] },
  },
  "monochrome": {
    "3-4": { present: [0.092, 0.092, 0.092, 0.092], web: [0.092, 0.092, 0.092, 0.092, 0.092] },
    "4": { present: [OK, OK, OK, OK], web: [OK, 2.66, OK, OK, OK] },
  },
  "blue-professional": {
    "3": { present: [2.70, 2.70, 2.70, 2.53], web: [2.55, 2.42, 2.70, 2.39, 2.70] },
  },
  "cobalt-grid": {
    "3": { present: [2.01, 2.01, 2.01, 2.01], web: [2.01, 1.83, 2.01, 2.01, 2.01] },
    "4": { present: [1.13, 1.13, 1.13, 1.13], web: [1.13, 1.03, 1.13, 1.13, 1.13] },
  },
  "cartesian": {
    "2": { present: [OK, OK, OK, OK], web: [2.97, 2.78, OK, OK, OK] },
    "3": { present: [1.76, 1.76, 1.76, 1.87], web: [1.67, 1.56, 1.76, 1.80, 1.76] },
  },
  "vellum": {
    "3": { present: [OK, OK, OK, OK], web: [OK, OK, OK, 2.94, OK] },
    "4": { present: [OK, OK, OK, OK], web: [OK, OK, OK, 2.65, OK] },
  },
  "biennale-yellow": {
    "2": { present: [2.23, 2.17, 2.07, 2.59], web: [2.40, 2.64, 2.59, 2.40, 2.59] },
    "3": { present: [2.46, 2.41, 2.29, 2.87], web: [2.66, 2.93, 2.87, 2.66, 2.87] },
    "3-4": { present: [OK, OK, OK, OK], web: [OK, 0.000, OK, OK, OK] },
    "4": { present: [2.46, 2.40, 2.29, 2.87], web: [2.66, 2.93, 2.87, 2.66, 2.87] },
  },
};
/** The least a chart may have, for a name such as "cover, colour 3 of a chart"; Infinity where nothing is known. */
export const knownInChart = (slug: string, form: "present" | "web", name: string): number => {
  const [, place, one, other] = /^([^,]+), colours? (\d)(?: and (\d))? of a chart$/.exec(name) ?? [];
  const known = CHARTS[slug]?.[other ? `${one}-${other}` : one]?.[form][PLACES.indexOf(place)] ?? OK;
  return known - (other ? 0.0006 : 0.006); // the numbers are rounded
};
