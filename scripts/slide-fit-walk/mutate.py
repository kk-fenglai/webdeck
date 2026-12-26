# Temporary: takes parts of the rule for the top edge out in turn and runs verify:fit; every one has to turn red.  mutate.py <number,...>
import subprocess, sys
J, C, T = "runtime/webdeck.js", "runtime/webdeck.css", ["light", "signal", "vellum"]
M = {
 "0": ("nothing broken", J, "p.top < -1 && ", "p.top < -1 && "),
 "1": ("the notice does not look at the top edge", J, "var all = fromTop(s), below", "var all = parts(s), below"),
 "2": ("the slide stays centred", C, ".slide.wd-top { justify-content: flex-start !important; }", ""),
 "3": ("it never goes back to the middle", J, '    s.classList.remove("wd-top");\n', ""),
 "4": ("what is placed above the edge counts", J, "p.top < -1 && !placed(p.owner, s)", "p.top < -1"),
 "5": ("not measured again", J, '    s.classList.add("wd-top");\n    return parts(s);', '    s.classList.add("wd-top");\n    return all;'),
}
bad = 0
for k in sys.argv[1].split(","):
    name, f, old, new = M[k]
    s = open(f).read(); assert s.count(old) == 1, (name, s.count(old))
    open(f, "w").write(s.replace(old, new))
    try:
        subprocess.run(["node", "packages/deck/scripts/gen-runtime.mjs"], check=True, capture_output=True)
        r = subprocess.run(["node", "--import", "tsx", "scripts/verify-fit.ts", *T], capture_output=True, text=True, timeout=120)
        out = [l for l in (r.stdout + r.stderr).strip().split("\n") if l.startswith("✗")]
        bad += bool(out) if k == "0" else not out
        print("RED  " if out else "GREEN", k, name, "|", (out[0] if out else (r.stdout + r.stderr)[-300:])[:300], flush=True)
    finally: open(f, "w").write(s)
sys.exit(1 if bad else 0)
