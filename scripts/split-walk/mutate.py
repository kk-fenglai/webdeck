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
P, G = "packages/deck/src/markdown.ts", "apps/web/components/theme-grid.tsx"
UNIT = ["unit"]
INK = ".slide.cover { --vt-ink: var(--vt-cover-ink); --vt-least: .85;"
WEB = '[data-tone="cover"] { --vt-ink: var(--vt-cover-ink); --vt-least: .85; '
CH = " --wd-chart-1: var(--vt-cover-1); --wd-chart-2: var(--vt-cover-2); --wd-chart-3: var(--vt-cover-3); --wd-chart-4: var(--vt-cover-4);"
MU, LI = " --wd-muted: rgba(var(--vt-ink), var(--vt-least));", " --wd-web-line: rgba(var(--vt-ink), .22);"
css = open(V).read().split("\n")
line = lambda start: next(l for l in css if l.startswith(start)) + "\n"
INH = next(l for l in css if "body.wd-web .slide.cover { --vt-ink: inherit" in l) + "\n"
M |= {
 "50": ("nothing broken", ALL, V, INK, INK),
 "51": ("emerald: the quiet colour on navy", ["emerald-editorial"], E, "  --wd-muted: color-mix(in srgb, var(--ee-emerald) 82%, var(--ee-ink));\n", ""),
 "52": ("signal: what is behind code on navy", ["signal"], S, "  --wd-surface: color-mix(in srgb, var(--sg-warm) 8%, var(--sg-navy));\n", ""),
 "53": ("the ink of a cover", ["vault"], V, INK, INK.replace("--vt-ink: var(--vt-cover-ink); ", "")),
 "54": ("how faint a text on a cover may get", ["vault"], V, INK, INK.replace(" --vt-least: .85;", "")),
 "55": ("links on a cover", ["vault"], V, '[data-theme="vault"] .slide.cover a { color: var(--wd-fg); }\n', ""),
 "56": ("what is still to be filled in, on a cover", ["vault"], V, '[data-theme="vault"] .slide.cover .wd-todo { color: #000; }\n', ""),
 "57": ("dark text on a light brand colour", ["vault"], K, "(luminance(c) + 0.05) < 3;", "(luminance(c) + 0.05) < 0;"),
 "58": ("the same on the web page", ["vault"], V, WEB, WEB.replace("var(--vt-cover-ink)", "255,255,255")),
 "59": ("bold text on a cover", ["vault"], V, " --wd-fg: rgb(var(--vt-ink));", ""),
 "60": ("the title of a chart on a cover", ["vault"], V, MU, ""),
 "61": ("the colours of a chart on a cover, presented", ["vault"], V, MU + CH, MU),
 "62": ("the colours of a chart on a cover, on the web page", ["vault"], V, LI + CH, LI),
 "63": ("how faint a text on a cover may get, on the web page", ["vault"], V, WEB, WEB.replace("--vt-least: .85; ", "")),
 "64": ("the colours for middle covers", ["vault"], V, line('html[data-theme="vault"][data-cover~="middle"]'), ""),
 "65": ("the colours for bright covers", ["vault"], V, line('html[data-theme="vault"][data-cover~="bright"]'), ""),
 "66": ("the colours for light covers", ["vault"], V, line('html[data-theme="vault"][data-cover~="light"]'), ""),
 "67": ("a cover beside the next slide", ["vault"], V, INH, ""),
 "68": ("the page says how light its cover is", ["vault"], P, "${cover}${brandStyle}", "${brandStyle}"),
 "80": ("the colours for pale covers", ["vault"], V, line('html[data-theme="vault"][data-cover~="pale"]'), ""),
 "81": ("where the light colours end", UNIT, K, "<= 0.255", "<= 0.3"),
 "82": ("where dark colours have room", UNIT, K, "< 0.1765", "< 0.16"),
 "83": ("dark text where the page says so", ["vault"], V, line('html[data-theme="vault"][data-cover~="dark-text"]'), ""),
 "69": ("the tile and the cover: one rule", UNIT, G, 'needsDarkText(brandBg) ? "#000000" : "#ffffff"', '"#ffffff"'),
 "70": ("three digits, and no #", UNIT, K, "[0-9a-f]{3}|", ""),
 "71": ("where middle begins", UNIT, K, "< 0.148", "< 0.2"),
 "72": ("where light begins", UNIT, K, "< 0.62", "< 0.5"),
}
for k, sel, pc in (("73", "h3", 52), ("74", "th", 50), ("75", ".wd-src", 45), ("76", "li::marker", 30), ("77", "p, [data-theme=\"vault\"] body.wd-web .slide li", 72), ("78", "td", 78), ("79", "h2", 82)):
    l = next(l for l in css if f"body.wd-web .slide {sel} {{" in l and "color-mix" in l) + "\n"
    M[k] = (f"the floor of {sel} on a web cover", ["vault"], V, l, l.replace(f"max({pc}%, var(--vt-least) * 100%)", f"{pc}%")); assert M[k][3] != M[k][4], k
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
