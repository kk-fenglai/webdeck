# Temporary: takes parts of the fix out in turn and runs verify:fit; every one has to turn red.  mutate.py <number,number,...>
import subprocess, sys
J, C, F = "runtime/webdeck.js", "runtime/webdeck.css", "apps/web/lib/slides/frame.ts"
FEW, WIDE = ["signal", "vellum"], ["emerald-editorial", "vellum", "blue-professional"]
M = {
 "0": ("nothing broken", ["signal", "vellum", "biennale-yellow"], J, "    return set.pages;", "    return set.pages;"),
 "10": ("pages lost when presenting begins", FEW, J, 'each(parent.querySelectorAll(":scope > .wd-page"), function (p) { deck.insertBefore(p, parent); });', ""),
 "13": ("centred pages stay centred", FEW, C, "body .wd-deck .slide.wd-page { justify-content: flex-start; align-content: start; }", ""),
 "14": ("the title's row on paper", ["signal", "vellum", "biennale-yellow"], C, "min-content minmax(min-content, 1fr)", "minmax(auto, 0) auto"),
 "14b": ("the title's row when presenting, the rule of the first pull request", FEW, C, "minmax(min-content, 0) auto", "minmax(auto, 0) auto"),
 "31": ("no watermark", FEW, "scripts/verify-fit.ts", 'watermark: { name: "Ann Lin", date: "2031-05-06" }', "watermark: null"),
 "32": ("slides that fit get an empty page", FEW, J, "    return set.pages;", "    return set.pages + 1;"),
 "33": ("slides that fit move a little on paper", FEW, F, "made=true;", 'made=true;document.adoptedStyleSheets=[Object.assign(new CSSStyleSheet())];document.adoptedStyleSheets[0].replaceSync("@media print{.slide h1{letter-spacing:.1px}}");'),
 "40": ("the reader is scrolled away", FEW, J, 'window.scrollTo({ left: x, top: y, behavior: "instant" });', ""),
 "42": ("the focus is not given again", ["signal"], F, "{f.blur();f.focus()}", "{}"),
 "43": ("a control outside loses the focus", ["signal"], F, "&&(document.activeElement===f||document.activeElement===document.body)", ""),
 "44": ("the focus is given again whether it is there or not", ["signal"], F, "d.focus===false&&", ""),
 "41": ("the end of a long slide in the studio, the first pull request", FEW, J, "if (!over.height) {", "if (false) {"),
}
bad = 0
for k in sys.argv[1].split(","):
    name, themes, f, old, new = M[k]
    s = open(f).read(); assert s.count(old) == 1, (name, s.count(old))
    open(f, "w").write(s.replace(old, new))
    try:
        subprocess.run(["node", "packages/deck/scripts/gen-runtime.mjs"], check=True, capture_output=True)
        r = subprocess.run(["node", "--import", "tsx", "scripts/verify-fit.ts", *themes], capture_output=True, text=True, timeout=120)
        out = [l for l in (r.stdout + r.stderr).strip().split("\n") if l.startswith("✗")]
        bad += bool(out) if k == "0" else not out
        print("RED  " if out else "GREEN", k, name, "|", (next((l for l in out if "paper is not as it was" in l), out[0]) if out else (r.stdout + r.stderr)[-300:])[:300], flush=True)
    finally: open(f, "w").write(s)
subprocess.run(["node", "packages/deck/scripts/gen-runtime.mjs"], check=True, capture_output=True)
sys.exit(1 if bad else 0)
