# Temporary: the 34 older parts.
# Takes each part of the fix out in turn and runs verify:fit; every one has to turn red.  slide-fit-2-mutate.py <number,...>
import subprocess, sys
W, want = ".", [int(i) for i in sys.argv[1].split(",")]
J, C, F, P = "runtime/webdeck.js", "runtime/webdeck.css", "apps/web/lib/slides/frame.ts", "apps/web/lib/slides/pdf.ts"
M = [
 ("no pages when printed", J, "if (!framed) { unpage(); makePages(); }", ""),
 ("pages left behind", J, "if (!framed) unpage(); if (left)", "if (left)"),
 ("no table head again", J, "to.insertBefore(head.cloneNode(true), to.firstChild);", "to.insertBefore(document.createElement('thead'), to.firstChild);"),
 ("lists start again", J, "if (from.tagName === \"OL\") to.start = from.start + n;", ""),
 ("a high row is not made smaller", J, "shrink(solid, flow, page, limit);", ""),
 ("everything too low is made smaller", J, "if (tall > limit - parseFloat(getComputedStyle(page).paddingTop) || ", "if (true || "),
 ("columns one after the other", J, "if (over.some(", "if (true || over.some("),
 ("a page number of their own", J, 'next.style.counterIncrement = "none";', ""),
 ("pages shown whatever the height", J, '"print and (height: " + set.pages * H + "px)"', '"print"'),
 ("the older pages go at once", J, "else setTimeout(drop, 1000, o);", "else drop(o);"),
 ("pages lost when presenting begins", J, 'each(parent.querySelectorAll(":scope > .wd-page"), function (p) { deck.insertBefore(p, parent); });', ""),
 ("real pictures not lent", J, "lent.push({ node: node, place: place, copy: copies[i] });", "copies[i] = node;"),
 ("something put in the page though all fits", J, "if (printed.length) onlyOnPaper(set);", "onlyOnPaper(set);"),
 ("centred pages stay centred", C, "body .wd-deck .slide.wd-page { justify-content: flex-start; align-content: start; }", ""),
 ("the title's row", C, "min-content minmax(min-content, 1fr)", "minmax(auto, 0) auto"),
 ("the page around is not told", F, 'post({type:"wd:pages",pages:w.paper()})', "w.paper()"),
 ("the page around does not grow", F, "var(--wd-pages,var(--wd-slides,1))", "var(--wd-slides,1)"),
 ("made as the page opens", F, 'document.documentElement.addEventListener("mouseleave",first);', "first();"),
 ("a late font is not noticed", F, 'document.fonts.addEventListener("loadingdone",function(){if(made)pages()})', "0"),
 ("Ctrl is not noticed", F, 'if(e.key==="Control"||e.key==="Meta"||e.ctrlKey||e.metaKey)first()', ""),
 ("the pointer is not noticed", F, 'document.documentElement.addEventListener("mouseleave",first);', ""),
 ("the window's focus is not noticed", F, 'addEventListener("blur",first);', ""),
 ("a late picture is not noticed", F, 'if(made&&t.closest&&t.closest(".slide:not(.wd-page)"))pages()', ""),
 ("the export names slides that only became smaller", P, ".filter((s) => s.pages > 1)", ""),
 ("made smaller, not in the middle", J, "(centred ? (width - box.offsetWidth * z) / 2 : 0)", "0"),
 ("the box is not counted where a page ends", J, "p.limit = limit - under(p.owner, page);", "p.limit = limit;"),
 ("a box that is too low is left as it is", J, "      l.box.style.height = height + \"px\";", ""),
 ("both, as at 13969d0", J, "      l.box.style.height = height + \"px\";", "", J, "p.limit = limit - under(p.owner, page);", "p.limit = limit;"),
 ("a table that is too low is left as it is", J, 'table.style.clipPath = "inset(0 0 " + l.by + "px)";', ""),
 ("a slide that fits is not looked at", J, "long[i] || squeezes(s) || lowBoxes(s, foot(s)).length", "long[i]"),
 ("a code box that gives way is left to it", J, "|| squeezes(s) ", ""),
 ("no watermark", "scripts/verify-fit.ts", 'watermark: { name: "Ann Lin", date: "2031-05-06" }', "watermark: null"),
 ("slides that fit get an empty page", J, "    return set.pages;", "    return set.pages + 1;"),
 ("slides that fit move a little on paper", F, 'made=true;', 'made=true;document.adoptedStyleSheets=[Object.assign(new CSSStyleSheet())];document.adoptedStyleSheets[0].replaceSync("@media print{.slide h1{letter-spacing:.1px}}");'),
 ("the columns take other widths", J, 'if (s.classList.contains("split")) keepTracks(page, s, true);', ""),
 ("a table without a head takes other widths", J, "if (t.rows.length && t.offsetWidth) keepTable(", "if (headOf(t) && t.offsetWidth) keepTable("),
 ("nor does its next page keep them", J, "if (to.rows[0].cells[k]) to.rows[0]", "if (false) to.rows[0]"),
 ("too wide a line pushes the others off the paper", J, "if (all > room + 1) {", "if (false) {"),
 ("a page with a wide line does not get its width", J, "if (ownWidths(pages[n])) cut(n);", ""),
 ("and what no longer fits is not cut again", J, "if (ownWidths(pages[n])) cut(n);", "ownWidths(pages[n]);"),
 ("the reader is scrolled away", J, 'window.scrollTo({ left: x, top: y, behavior: "instant" });', ""),
]
bad = 0
for i, (name, f, old, new, *more) in enumerate(M):
    if i not in want: continue
    s = open(f"{W}/{f}").read(); assert s.count(old) == 1, (name, s.count(old))
    n = s.replace(old, new)
    if more: assert n.count(more[1]) == 1; n = n.replace(more[1], more[2])
    open(f"{W}/{f}", "w").write(n)
    try:
        subprocess.run(["node", "packages/deck/scripts/gen-runtime.mjs"], cwd=W, check=True, capture_output=True)
        r = subprocess.run(["node", "--import", "tsx", "scripts/verify-fit.ts", *(["signal", "vellum"] if i < 25 else ["biennale-yellow", "light"] if i in (35, 36, 37) else ["emerald-editorial", "vellum", "blue-professional"])], cwd=W, capture_output=True, text=True, timeout=100)
        out = (r.stdout + r.stderr).strip().split("\n")
        red = "✗" in r.stdout + r.stderr; bad += not red; print("RED  " if red else "GREEN", i, name, "|", " ; ".join([l for l in out if l.startswith("✗")][:3])[:330] if red else (r.stdout + r.stderr)[-300:], flush=True)
    finally: open(f"{W}/{f}", "w").write(s)
subprocess.run(["node", "packages/deck/scripts/gen-runtime.mjs"], cwd=W, check=True, capture_output=True)
sys.exit(1 if bad else 0)
