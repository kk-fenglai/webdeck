#!/usr/bin/env bash
# Breaks the fix one way at a time and expects its tests to fail. Each mistake: a name, the file, what is right, what is wrong.
noticed=0 tried=0
T=apps/web/lib/removed-file.test.ts
run() { TSX_TSCONFIG_PATH=apps/web/tsconfig.json node --import tsx --test $T > "$RUNNER_TEMP/out.txt" 2>&1; }
mistake() {
  tried=$((tried + 1))
  echo "== $1"
  RIGHT="$3" WRONG="$4" node -e 'const fs = require("fs"), f = process.argv[1], s = fs.readFileSync(f, "utf8"), { RIGHT, WRONG } = process.env;
    if (s.split(RIGHT).length !== 2) { console.log("not found once: " + RIGHT); process.exit(1); }
    fs.writeFileSync(f, s.replace(RIGHT, () => WRONG));' "$2" || return
  if run; then echo "NOT NOTICED"; else noticed=$((noticed + 1)); grep -E "^✖ |^ℹ (pass|fail) " "$RUNNER_TEMP/out.txt" | grep -v "failing tests" | sort -u | cut -c1-200; fi
  git checkout -q -- "$2"
}
run || { echo "red before any mistake"; tail -60 "$RUNNER_TEMP/out.txt"; exit 1; }
L=apps/web/lib
mistake "the prompt is given all values and charts" $L/ai/slides.ts 'dataForAi(o.data, o.sources)' '{ values: Object.values(o.data.values), charts: Object.values(o.data.charts), withheld: [] as string[] }'
mistake "a figure worked out from it is given" $L/slides/removed.ts 'v.source.of.some((k) => found.has(k))' 'v.source.of.length < 0'
mistake "earlier replies are given" $L/slides/run-turn.ts 'messagesForAi(o.stored, o.sources)' 'o.stored'
mistake "read_page returns all values and charts" $L/connector/pages.ts 'dataForAi(await loadDeckData(deck.id), sources)' 'await loadDeckData(deck.id).then((d) => ({ values: Object.values(d.values), charts: Object.values(d.charts), withheld: [] as string[] }))'
mistake "a resumed run and a failure keep the material" $L/slides/remove-file.ts '    await forgetMaterial(tx, deckId, file, since);' ''
mistake "the choice about internal columns is kept" $L/slides/remove-file.ts '    await forgetInternal(deckId, tx, fileId);' ''
mistake "it can be removed while the AI writes" $L/slides/remove-file.ts 'return { removed: "busy", keys: [] }' 'void 0'
mistake "a knowledge base file is deleted too" $L/slides/delete.ts ', eq(knowledgeFiles.purpose, "report"))).for' ')).for'
mistake "a file another project uses is deleted" $L/slides/delete.ts 'if (stillUsed) continue;' ''
mistake "anyone who may view the project may remove" 'apps/web/app/api/slides/[id]/files/route.ts' 'm.deck, "edit")' 'm.deck, "view")'
echo "mistakes: tried $tried, noticed $noticed"
[ "$noticed" = "$tried" ]
