#!/bin/bash
# Temporary. parts.sh <folder build.mjs wrote> "<browser> <size>"...: runs these parts of the walk, two at once, and is red unless every check there has to be ran and passed. WANT is that number.
WANT=${WANT:?how many checks there have to be}
built=$1; shift
out=$(mktemp -d)
for part in "$@"; do
  while [ "$(jobs -rp | wc -l)" -ge 2 ]; do wait -n; done
  (timeout 240 node --import tsx scripts/advanced-undo-walk/walk.mts $part "$built" > "$out/$part.txt" 2>&1; echo $? > "$out/$part.code") &
done
wait
failed=0
for part in "$@"; do cat "$out/$part.txt"; [ "$(cat "$out/$part.code")" = 0 ] || { echo "FAIL $part ended with $(cat "$out/$part.code")"; failed=1; }; done
total=$(cat "$out"/*.txt | sed -nE 's/^checks \(.*\): expected ([0-9]+), ran ([0-9]+), passed ([0-9]+)$/\1 \2 \3/p' | awk '{e+=$1; r+=$2; p+=$3} END {print e+0, r+0, p+0}')
echo "all parts: there have to be $WANT; expected, ran, passed: $total"
[ "$total" = "$WANT $WANT $WANT" ] || failed=1
exit $failed
