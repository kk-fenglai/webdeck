# Temporary: takes parts of the fix out in turn and runs verify:fit; every one has to turn red.  mutate.py <number,number,...>
import subprocess, sys
J, C = "runtime/webdeck.js", "runtime/webdeck.css"
G, E = "themes/cobalt-grid/theme.css", "themes/emerald-editorial/theme.css"
CG, EE, UNIT = ["cobalt-grid"], ["emerald-editorial"], ["unit"]
F = "--wd-chart-4: #646685;"
UL, OL = "width: 18px; height: 3px; background: currentColor;", "  font: 900 36px/1 var(--wd-display); letter-spacing: -.02em; font-variation-settings: \"opsz\" 14;\n}"
M = {
 "50": ("nothing broken", CG + EE, G, F, F),
 "1": ("the fourth colour of cobalt-grid as it was", CG, G, F, "--wd-chart-4: #B4B8F2;"),
 "2": ("the fourth colour like the second", CG, G, F, "--wd-chart-4: #0F176E;"),
 "3": ("the dashes of emerald-editorial in navy", EE, E, UL, UL.replace("currentColor", "#0f1a5c")),
 "4": ("the numbers of emerald-editorial in navy", EE, E, OL, OL.replace("\n}", " color: #0f1a5c;\n}")),
}
bad = 0
for k in sys.argv[1].split(","):
    name, themes, f, old, new = M[k]
    s = open(f).read(); assert s.count(old) == 1, (name, s.count(old))
    open(f, "w").write(s.replace(old, new))
    try:
        subprocess.run(["node", "packages/deck/scripts/gen-runtime.mjs"], check=True, capture_output=True)
        cmd = ["--test", "packages/deck/src/themes.test.ts", "apps/web/lib/ui/theme-pictures.test.ts"] if themes == ["unit"] else ["scripts/verify-fit.ts", *themes]
        r = subprocess.run(["node", "--import", "tsx", *cmd], capture_output=True, text=True, timeout=240)
        out = [l for l in (r.stdout + r.stderr).strip().split("\n") if l.startswith("✗")] or [l for l in r.stdout.split("\n") if themes == ["unit"] and l.startswith("✖")]
        bad += bool(out) or r.returncode != 0 if k in ("0", "50") else not out
        print("RED  " if out else "GREEN", k, name, f"| {len(out)} lines, in", len({l.split(":")[0] for l in out} - {"✗ export", "✗ public page"}), "themes |", (out[0] if out else (r.stdout + r.stderr)[-300:])[:260], flush=True)
    finally: open(f, "w").write(s)
subprocess.run(["node", "packages/deck/scripts/gen-runtime.mjs"], check=True, capture_output=True)
sys.exit(1 if bad else 0)
