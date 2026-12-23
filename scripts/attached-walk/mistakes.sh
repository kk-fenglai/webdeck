#!/usr/bin/env bash
# Each mistake: a name, the file, what is right, what is wrong, the tests that must fail.
noticed=0 tried=0
run() { TSX_TSCONFIG_PATH=apps/web/tsconfig.json node --import tsx --test "$1" > "$RUNNER_TEMP/out.txt" 2>&1; }
mistake() {
  tried=$((tried + 1))
  echo "== $1"
  RIGHT="$3" WRONG="$4" node -e 'const fs = require("fs"), f = process.argv[1], s = fs.readFileSync(f, "utf8"), { RIGHT, WRONG } = process.env;
    if (s.split(RIGHT).length !== 2) { console.log("not found once: " + RIGHT); process.exit(1); }
    fs.writeFileSync(f, s.replace(RIGHT, () => WRONG));' "$2" || return
  if run "$5"; then echo "NOT NOTICED"; else noticed=$((noticed + 1)); grep -E "^✖ |^ℹ (pass|fail) " "$RUNNER_TEMP/out.txt" | grep -v "failing tests" | sort -u | cut -c1-200; fi
  git checkout -q -- "$2"
}
T=apps/web/lib/attached-cost.test.ts
run $T || { echo "red before any mistake"; tail -40 "$RUNNER_TEMP/out.txt"; exit 1; }
mistake "the prompt is given the whole sheet" apps/web/lib/slides/source-text.ts 'sheetsToPrompt(sentFile(f).sheets!)' 'sheetsToPrompt(f.sheets!)' $T
mistake "a citation is checked against the whole file" apps/web/lib/slides/sources.ts '[f.id, sentFile(f)]' '[f.id, f]' $T
mistake "anyone who may view the project may choose" 'apps/web/app/api/slides/[id]/files/route.ts' 'm.deck, "edit")' 'm.deck, "view")' $T
mistake "an empty value is looked for in the quotes" apps/web/lib/ai/extract.ts 'if (value.trim()) dropped.push(value);' 'dropped.push(value);' apps/web/lib/ai/internal-columns.test.ts
echo "mistakes: tried $tried, noticed $noticed"
[ "$noticed" = 4 ]
