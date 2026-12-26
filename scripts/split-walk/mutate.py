# Temporary: takes parts of the fix out in turn and runs verify:fit; every one has to turn red.  mutate.py <number,number,...>
import subprocess, sys
J, C = "runtime/webdeck.js", "runtime/webdeck.css"
FEW, ALL = ["light", "vellum"], []
WORDS = ".slide.split:not(:has(table), .wd-had-table) { overflow-wrap: anywhere; }"
CODE = " white-space: pre-wrap; overflow-wrap: anywhere; }"
PHONE = "body.wd-web .slide pre { padding: 14px 16px; border-radius: 10px; white-space: pre; }"
WIDTH = "body.wd-web .slide > :is(pre, :has(pre)) { max-width: 100% !important; }"
M = {
 "0": ("nothing broken", ALL, C, WORDS, WORDS),
 "1": ("without the rule for long words", ALL, C, WORDS, ""),
 "2": ("without the rule for code", ALL, C, CODE, " }"),
 "3": ("long words also beside a table, the table as it is", FEW, C, WORDS, ".slide.split { overflow-wrap: anywhere; } .slide.split table { overflow-wrap: normal; }"),
 "4": ("long words in the table too", FEW, C, WORDS, ".slide.split { overflow-wrap: anywhere; }"),
 "5": ("break-word for long words", FEW, C, WORDS, WORDS.replace("anywhere", "break-word")),
 "6": ("paper does not remember the table", ["light", "dark", "vellum"], J, 'if (s.querySelector("table")) page.classList.add("wd-had-table");', ""),
 "7": ("code breaks only between words", FEW, C, CODE, " white-space: pre-wrap; }"),
 "8": ("the phone without its own rule", FEW, C, PHONE, PHONE.replace(" white-space: pre;", "")),
 "9": ("equal columns instead of code that breaks", FEW, C, CODE, " } .slide.split { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }"),
 "10": ("columns do not keep their width on paper (the pull request below)", FEW, J, 'if (s.classList.contains("split")) keepTracks(page, s, true);', ""),
 "11": ("a centred slide stays centred (the pull requests below)", ["light", "vellum"], C, ".slide.wd-top { justify-content: flex-start !important; }", ""),
 "12": ("a column is squeezed on paper (the pull request below)", ["vellum"], C, ".slide.wd-page > *, .slide.wd-page > .col > * {", ".slide.wd-page > * {"),
 "13": ("paper has a rule of its own (the pull request below)", ["light", "vellum"], J, "return !!firstBelow(s, foot(s), fromTop(s));", 's.classList.remove("wd-top"); return !!firstBelow(s, foot(s));'),
}
M |= {
 "20": ("the rule for code in columns only, as before", ALL, C, CODE, " } .slide.split pre {" + CODE),
 "21": ("a centred box on a phone is as wide as its code", ALL, C, WIDTH, ""),
 "23": ("a theme may set its own width on a phone", ["light", "vault", "emerald-editorial"], C, WIDTH, WIDTH.replace(" !important", "")),
 "22": ("text cut off at the sides is not said", FEW, J, "return p ? named(p.owner) : null;", "return null;"),
}
E = "themes/emerald-editorial/theme.css"; W = ".wd-chart { margin: 0; width: 100%; max-width: 640px; }"
M |= {
 "30": ("a chart is as wide as its content", ALL, C, W, W.replace(" width: 100%;", "")),
 "31": ("only on centred slides, not on covers", ALL, C, W, W.replace(" width: 100%;", "") + " .slide.center > .wd-chart { width: 100%; }"),
 "32": ("the quiet colour of the emerald pages on navy", ["emerald-editorial"], E, "  --wd-muted: color-mix(in srgb, var(--ee-emerald) 82%, var(--ee-ink));\n", ""),
 "33": ("the padding of code in a sentence in a code box", ["emerald-editorial"], E, "font-size: 18px; padding: 0; }", "font-size: 18px; }"),
}
S, V, K = "themes/signal/theme.css", "themes/vault/theme.css", "packages/deck/src/themes.ts"
INK = ".slide.cover { --vt-ink: var(--wd-on-brand, 255,255,255); --vt-least: .85;"
M |= {
 "50": ("nothing broken", ALL, V, INK, INK),
 "51": ("emerald: the quiet colour on navy", ["emerald-editorial"], E, "  --wd-muted: color-mix(in srgb, var(--ee-emerald) 82%, var(--ee-ink));\n", ""),
 "52": ("signal: what is behind code on navy", ["signal"], S, "  --wd-surface: color-mix(in srgb, var(--sg-warm) 8%, var(--sg-navy));\n", ""),
 "53": ("vault: the ink of a cover", ["vault"], V, INK, INK.replace("--vt-ink: var(--wd-on-brand, 255,255,255); ", "")),
 "54": ("vault: how faint a text on a cover may get", ["vault"], V, INK, INK.replace(" --vt-least: .85;", "")),
 "55": ("vault: links on a cover", ["vault"], V, '[data-theme="vault"] .slide.cover a { color: var(--wd-fg); }\n', ""),
 "56": ("vault: what is still to be filled in, on a cover", ["vault"], V, '[data-theme="vault"] .slide.cover .wd-todo { color: #000; }\n', ""),
 "57": ("vault: dark text on a light brand colour", ["vault"], K, "(light(0) + 0.05) < 3;", "(light(0) + 0.05) < 0;"),
 "58": ("vault: the same on the web page", ["vault"], V, "{ --vt-ink: var(--wd-on-brand, 255,255,255); --wd-web-bg", "{ --vt-ink: 255,255,255; --wd-web-bg"),
 "59": ("vault: bold text on a cover", ["vault"], V, " --wd-fg: rgb(var(--vt-ink));", ""),
 "60": ("vault: the title of a chart on a cover", ["vault"], V, " --wd-muted: rgba(var(--vt-ink), .85);", ""),
}
bad = 0
for k in sys.argv[1].split(","):
    name, themes, f, old, new = M[k]
    s = open(f).read(); assert s.count(old) == 1, (name, s.count(old))
    open(f, "w").write(s.replace(old, new))
    try:
        subprocess.run(["node", "packages/deck/scripts/gen-runtime.mjs"], check=True, capture_output=True)
        r = subprocess.run(["node", "--import", "tsx", "scripts/verify-fit.ts", *themes], capture_output=True, text=True, timeout=240)
        out = [l for l in (r.stdout + r.stderr).strip().split("\n") if l.startswith("✗")]
        bad += bool(out) or r.returncode != 0 if k in ("0", "50") else not out
        print("RED  " if out else "GREEN", k, name, f"| {len(out)} lines, in", len({l.split(":")[0] for l in out} - {"✗ export", "✗ public page"}), "themes |", (out[0] if out else (r.stdout + r.stderr)[-300:])[:260], flush=True)
    finally: open(f, "w").write(s)
subprocess.run(["node", "packages/deck/scripts/gen-runtime.mjs"], check=True, capture_output=True)
sys.exit(1 if bad else 0)
