#!/bin/bash
# run.sh <part>: starts both built sites and runs the checks of one part, one browser at a time.
# Needs WALK (a scratch folder with seed.json), OLD_TREE, DATABASE_URL and AUTH_SECRET.
R=$PWD; D=$R/scripts/content-walk; failed=0; : > "$WALK/tally.txt"
export AUTH_TRUST_HOST=true NEXT_TELEMETRY_DISABLED=1
(cd "$R/apps/web" && NEXT_PUBLIC_APP_URL=http://localhost:3100 exec node ../../node_modules/next/dist/bin/next start -p 3100) > "$WALK/server-new.log" 2>&1 & A=$!
(cd "$OLD_TREE/apps/web" && NEXT_PUBLIC_APP_URL=http://localhost:3200 exec node ../../node_modules/next/dist/bin/next start -p 3200) > "$WALK/server-old.log" 2>&1 & B=$!
trap 'kill $A $B 2>/dev/null' EXIT
for port in 3100 3200; do for i in $(seq 60); do curl -sf -o /dev/null "http://localhost:$port/login" && break; sleep 1; done; done

# walk <old|new> <script>: one script on one tree
walk() { echo "::group::$2 on the $1 code"; local t=$SECONDS; WHICH=$1 timeout 240 node "$D/$2.mjs" || failed=1; echo "took $((SECONDS - t)) s"; echo "::endgroup::"; tail -1 "$WALK/tally.txt"; }
if [ "$1" = site ]; then
  for w in new old; do walk $w isolate; done
  for w in old new; do walk $w extras; walk $w behave; walk $w studio; done
  walk new timing
  names="isolate.new isolate.old extras.new extras.old behave.new behave.old studio.new studio.old timing.new"
else
  for w in new old; do walk $w engines; done
  walk new chart; walk new links; walk old links
  echo "::group::exports"
  printf '#!/bin/bash\nsleep 19\nexec "%s" "$@"\n' "$CHROMIUM_PATH" > "$WALK/slow-chromium"; chmod +x "$WALK/slow-chromium"
  first=apps/web/lib/slides/pictures-first.ts; git show 1d98f80^:apps/web/lib/slides/pictures.ts > $first
  new() { node --import tsx "$D/export.mts" "$@" || failed=1; }
  old() { (cd "$OLD_TREE" && TSX_TSCONFIG_PATH=$OLD_TREE/apps/web/tsconfig.json node --import tsx "$OLD_TREE/scripts/content-walk/export.mts" "$@") || failed=1; }
  old old; new new pictures; new strict pictures strict
  # with a browser that takes 19 seconds to start; three at a time, they only wait
  export CHROMIUM_PATH=$WALK/slow-chromium
  old slow-old & x=$!; new slow-first pictures-first & y=$!; new slow-new pictures & z=$!; wait $x $y $z
  rm $first; echo "::endgroup::"
  walk new export-compare
  names="engines.new engines.old chart.new links.new links.old export-compare.new"
fi
echo "::group::the sites' own logs"; tail -40 "$WALK/server-new.log"; echo ----; tail -40 "$WALK/server-old.log"; echo "::endgroup::"

echo "=== $1"; cat "$WALK/tally.txt"
for n in $names; do grep -q " ${n%.*}.mjs ${n#*.}: " "$WALK/tally.txt" || { echo "FAIL $n did not report"; failed=1; }; done
awk -F'[^0-9]+' '{ sub(/^.*应有/, "应有"); split($0, x, /[^0-9]+/); p += x[2]; r += x[3]; k += x[4] } END { printf "合计：应有 %d 条，实际执行 %d 条，通过 %d 条\n", p, r, k; exit !(p == r && r == k) }' "$WALK/tally.txt" || failed=1
node "$D/pictures.mjs" "$1" || failed=1
exit $failed
