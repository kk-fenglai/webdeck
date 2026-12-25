#!/bin/bash
# Temporary. parts.sh <folder build.mjs wrote> <browser>...: the whole walk, two parts at once; red unless every check there has to be ran and passed.
built=$1; shift
out=$(mktemp -d); want=0; parts=()
A="light dark vault emerald-editorial"; B="signal monochrome blue-professional cobalt-grid"; C="cartesian biennale-yellow vellum"
for e in "$@"; do
  parts+=("present.mts $e $A" "present.mts $e $B" "present.mts $e $C" "moves.mts $e" "columns.mts $e" "layout.mts $e" "studio.mts $e $built")
  want=$((want + 1750 + 154 + 14 + 33 + $([ "$e" = chromium ] && echo 26 || echo 17)))
done
for i in "${!parts[@]}"; do
  while [ "$(jobs -rp | wc -l)" -ge 2 ]; do wait -n; done
  # shellcheck disable=SC2086 # the words of a part are its arguments
  (timeout 400 node --import tsx scripts/slide-fit-walk/${parts[$i]} > "$out/$i.txt" 2>&1; echo $? > "$out/$i.code") &
done
wait
failed=0
for i in "${!parts[@]}"; do echo "== ${parts[$i]}"; cat "$out/$i.txt"; [ "$(cat "$out/$i.code")" = 0 ] || { echo "FAIL ended with $(cat "$out/$i.code")"; failed=1; }; done
total=$(cat "$out"/*.txt | sed -nE 's/^([0-9]+) of ([0-9]+) checks run, ([0-9]+) passed, .*$/\1 \2 \3/p' | awk '{r+=$1; e+=$2; p+=$3} END {print e+0, r+0, p+0}')
echo "all parts: there have to be $want; expected, ran, passed: $total"
[ "$total" = "$want $want $want" ] || failed=1
exit $failed
