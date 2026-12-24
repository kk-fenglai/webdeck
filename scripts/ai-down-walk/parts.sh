#!/bin/bash
# Temporary. parts.sh <checks there have to be> "<browser> <language>"...: runs these parts of the walk one after another and is red unless every check ran and passed.
# One at a time: whether the AI works is known to the whole site, so two parts would tell each other.
want=$1; shift
out=$(mktemp -d)
for part in "$@"; do
  while [ "$(jobs -rp | wc -l)" -ge 1 ]; do wait -n; done
  (node --import tsx scripts/ai-down-walk/walk.mts $part > "$out/$part.txt" 2>&1; echo $? > "$out/$part.code") &
done
wait
failed=0
for part in "$@"; do cat "$out/$part.txt"; [ "$(cat "$out/$part.code")" = 0 ] || { echo "FAIL $part ended with $(cat "$out/$part.code")"; failed=1; }; done
total=$(cat "$out"/*.txt | sed -nE 's/^checks \(.*\): expected ([0-9]+), ran ([0-9]+), passed ([0-9]+)$/\1 \2 \3/p' | awk '{e+=$1; r+=$2; p+=$3} END {print e+0, r+0, p+0}')
echo "all parts: there have to be $want; expected, ran, passed: $total"
[ "$total" = "$want $want $want" ] || failed=1
exit $failed
