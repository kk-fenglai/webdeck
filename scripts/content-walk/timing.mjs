// Both sites side by side on one machine, turn by turn: how long the home page takes with its covers, and a public page until its slides run.
import { BASES, check, done, launch, note, plan, seed, signIn } from "./lib.mjs";
plan(1);
const b = await launch(), ctx = {}, got = { home: { old: [], new: [] }, public: { old: [], new: [] } };
for (const w of ["old", "new"]) { ctx[w] = await b.newContext({ viewport: { width: 1366, height: 900 } }); await signIn(ctx[w], undefined, BASES[w]); }
const home = async (w) => { const h = await ctx[w].newPage(), s = performance.now(); await h.goto(`${BASES[w]}/home`, { waitUntil: "load" }); const t = performance.now() - s; await h.close(); return t; };
const pub = async (w) => { const c = await b.newContext(), h = await c.newPage(), s = performance.now(); await h.goto(`${BASES[w]}/p/${seed.plain.slug}`, { waitUntil: "commit" }); for (;;) { let ok = false; for (const x of h.frames()) ok ||= await x.evaluate(() => !!window.webdeck && !!document.querySelector("section.slide")).catch(() => false); if (ok) break; await h.waitForTimeout(5); } const t = performance.now() - s; await c.close(); return t; };
for (const w of ["old", "new"]) { await home(w); await pub(w); }
const ROUNDS = 12;
for (let i = 0; i < ROUNDS; i++) for (const w of i % 2 ? ["new", "old"] : ["old", "new"]) { got.home[w].push(Math.round(await home(w))); got.public[w].push(Math.round(await pub(w))); }
const mid = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
for (const k of ["home", "public"]) { const { old, new: now } = got[k], d = now.map((x, i) => x - old[i]); note(k, { old, new: now, "median old": mid(old), "median new": mid(now), "new slower in": `${d.filter((x) => x > 0).length} of ${ROUNDS}`, "median difference ms": mid(d) }); }
check("every round was measured", Object.values(got).every((g) => g.old.length === ROUNDS && g.new.length === ROUNDS)); await done(b);
