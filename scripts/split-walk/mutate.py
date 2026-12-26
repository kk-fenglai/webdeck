# Temporary: takes parts of the fix out in turn and runs verify:fit; every one has to turn red.  mutate.py <number,number,...>
import subprocess, sys
C, TS, CH, MD = "runtime/webdeck.css", "packages/deck/src/themes.ts", "packages/deck/src/chart.ts", "packages/deck/src/markdown.ts"
T = lambda t: f"themes/{t}/theme.css"
def colour(t, old, new, f=None, of=1): return (f"{t}: {new} as it was, {old}", [t], f or T(t), new, old, of)
V = "vault"
ALGO = "for (let part = 100; part >= 0; part--) {"
M = {
 "50": ("nothing broken", [V, "emerald-editorial", "cartesian"], T(V), "--wd-chart-2: #8c6d16;", "--wd-chart-2: #8c6d16;", 1),
 "1": ("vault: links in the brand itself (the unit test)", ["unit"], TS, ALGO, "for (let part = 100; part > 100; part--) {", 1),
 "2": ("vault: links in the brand itself (verify:fit)", [V], TS, ALGO, "for (let part = 100; part > 100; part--) {", 1),
 "3": ("vault: a link a little too light", ["unit"], TS, "contrast(shade.map((v) => v / 255), box) >= 3", "contrast(shade.map((v) => v / 255), box) >= 2.9", 1),
 "4": ("vault: the theme does not take the colour of a link", [V], T(V), "var(--wd-brand-link, var(--wd-brand))", "var(--wd-brand)", 1),
 "5": ("vault: the page number of a cover in the ink of the paper", [V], T(V), ".wd-counter { color: rgb(var(--vt-cover-ink)); }", ".wd-counter { }", 1),
 "6": ("vault: its button in the ink of the paper", [V], T(V), ".wd-counter button { color: inherit; }", ".wd-counter button { }", 1),
 "7": ("vault: list marks presented at 30 %", [V], T(V), "li::marker { color: rgba(var(--vt-ink), max(.5,", "li::marker { color: rgba(var(--vt-ink), max(.3,", 1),
 "8": ("vault: list marks on the web page at 30 %", [V], T(V), "li::marker { color: color-mix(in srgb, var(--wd-web-fg) max(50%,", "li::marker { color: color-mix(in srgb, var(--wd-web-fg) max(30%,", 1),
 "9": colour(V, "#8a6d1e", "#8c6d16"), "10": colour(V, "#737373", "#777183"), "11": colour(V, "#4f7a64", "#2c805c"), "12": colour(V, "#7fb59b", "#78b799"), "13": colour(V, "#a3a3a3", "#b09aa7"),
 "14": colour("cobalt-grid", "#7A82EA", "#4260C5"), "15": colour("cobalt-grid", "#5A6697", "#3A527D"),
 "16": colour("biennale-yellow", "#E26B4A", "#C8471F"), "17": colour("biennale-yellow", "#8285A0", "#6D7091"), "18": colour("biennale-yellow", "#8F8A1A", "#7A7500"),
 "19": colour("cartesian", "#B8B0A4", "#4E3A2A"), "20": ("cartesian: the second colour on the web page as it was", ["cartesian"], T("cartesian"), " --wd-chart-2: #8D786A;", "", 2), "21": ("cartesian: list marks on the web page as they were", ["cartesian"], T("cartesian"), " --ct-taupe: #8D786A;", "", 2),
 "22": colour("blue-professional", "#8A90F7", "#7B79E3"), "23": colour("dark", "#b5521e", "#be5e30"),
 "24": colour("monochrome", "#8a8a80", "#808076"), "25": colour("monochrome", "#6f6f64", "#616157"), "26": colour("monochrome", "#4a4a42", "#43433c"),
 "27": colour("vellum", "#A09B64", "#A59D5D"), "28": colour("vellum", "#5A9C98", "#53A9A5"), "29": colour("vellum", "#86C2BA", "#8CC8C0"),
 "30": colour("emerald-editorial", "#0b6e4a", "#00764c"), "31": colour("emerald-editorial", "#4a5896", "#4b5aa6"), "32": colour("emerald-editorial", "#1f5d70", "#205363"),
 "33": ("emerald-editorial: the source in a quotation as faint as it was", ["emerald-editorial"], T("emerald-editorial"), "blockquote .wd-src { opacity: .68; }", "blockquote .wd-src { }", 1),
 "34": colour("signal", "#806128", "--wd-chart-2: #795400"), "35": colour("signal", "#5A6270", "#58647A"), "36": colour("signal", "#F0ECE3", "#F9F9F4", of=2), "37": colour("signal", "#E2DCD0", "#DCD5C7", of=2),
 "38": colour("light", "#6b6860", "#6f757b", C), "39": colour("light", "#7a5a2e", "#7b5314", C),
}
M["34"] = ("signal: --wd-chart-2 as it was, #806128", ["signal"], T("signal"), "--wd-chart-2: #795400", "--wd-chart-2: #806128", 1)
TWO, UNIT = ["cartesian", "monochrome"], ["unit"]
WH = "polyline:where(:not([stroke-dasharray])) {"
M.update({
 "40": ("two lines with the same dashes (the unit test)", UNIT, CH, '"2 5"', '"8 5"', 1),
 "41": ("two lines with the same dashes (verify:fit)", TWO, CH, '"2 5"', '"8 5"', 1),
 "42": ("the samples of the legend are not dashed (the unit test)", UNIT, CH, "${stroke(i, true)}/>", "${stroke(i, false)}/>", 1),
 "43": ("the samples of the legend are not dashed (verify:fit)", TWO, CH, "${stroke(i, true)}/>", "${stroke(i, false)}/>", 1),
 "44": ("the lines are not dashed, only their samples", TWO, CH, "${stroke(si, dashed)} points", "${stroke(si, false)} points", 1),
 "45": ("squares in the legend of dashed lines", UNIT, CH, "const line = dashed ? { x, y } : undefined", "const line = undefined", 1),
 "46": ("the room of a legend worked out for squares", UNIT, CH, "const width = dashed ? SAMPLE + SAMPLE_GAP + roomFor(s.name, 12) : ", "const width = ", 1),
 "47": ("a long name never goes below its sample", UNIT, CH, "below = dashed && x + width > w", "below = false", 1),
 "48": ("cartesian and monochrome do not ask for dashes", TWO, "themes/index.json", '"dashedLines": true,', '"dashedLines": false,', 2),
 "49": ("the page does not hand on what the theme asks", TWO, MD, "const { dashedLines } = getTheme(meta.theme);", "const dashedLines = false;", 1),
 "51": ("dashed lines are drawn in like the others", TWO, C, WH, "polyline {", 1),
 "52": ("the rule wins over the one for reduced motion", ["light"], C, WH, "polyline:not([stroke-dasharray]) {", 1),
 "53": ("bars get the legend of lines", UNIT, CH, 'dashed = dashedLines && chart.type === "line"', "dashed = dashedLines", 1),
})
bad = 0
for k in sys.argv[1].split(","):
    name, themes, f, old, new, times = M[k]
    s = open(f).read(); assert s.count(old) == times, (name, s.count(old))
    open(f, "w").write(s.replace(old, new))
    try:
        subprocess.run(["node", "packages/deck/scripts/gen-runtime.mjs"], check=True, capture_output=True)
        cmd = ["--test", "packages/deck/src/themes.test.ts", "packages/deck/src/chart.test.ts", "apps/web/lib/ui/theme-pictures.test.ts"] if themes == ["unit"] else ["scripts/verify-fit.ts", *themes]
        r = subprocess.run(["node", "--import", "tsx", *cmd], capture_output=True, text=True, timeout=240)
        out = [l for l in (r.stdout + r.stderr).strip().split("\n") if l.startswith("✗")] or [l for l in r.stdout.split("\n") if themes == ["unit"] and l.startswith("✖")]
        bad += bool(out) or r.returncode != 0 if k in ("0", "50") else not out
        print("RED  " if out else "GREEN", k, name, f"| {len(out)} lines, in", len({l.split(":")[0] for l in out} - {"✗ export", "✗ public page"}), "themes |", (out[0] if out else (r.stdout + r.stderr)[-300:])[:260], flush=True)
    finally: open(f, "w").write(s)
subprocess.run(["node", "packages/deck/scripts/gen-runtime.mjs"], check=True, capture_output=True)
sys.exit(1 if bad else 0)
