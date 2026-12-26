#!/bin/bash
# Temporary. parts.sh <folder build.mjs wrote> <browser> <part of the walk>: red unless every check there has to be ran and passed. Two at once.
built=$1 e=$2; out=$(mktemp -d)
case $3 in
  a) want=728; parts=("present.mts $e light dark vault emerald-editorial") ;;
  b) want=584; parts=("present.mts $e signal monochrome blue-professional cobalt-grid") ;;
  c) want=438; parts=("present.mts $e cartesian biennale-yellow vellum") ;;
  keys) want=40; parts=("keys.mts $e $built") ;;
  seen) want=60; parts=("seen.mts $e $built") ;; # alone: how long it takes is measured
  moves) want=$((176 + 33 + 108 + 14 + $([ "$e" = chromium ] && echo 25 || echo 17))); parts=("columns.mts $e" "layout.mts $e" "studio.mts $e $built" "swipe.mts $e $built" "moves.mts $e") ;;
  *) echo "no part $3"; exit 1 ;;
esac
for i in "${!parts[@]}"; do
  while [ "$(jobs -rp | wc -l)" -ge 2 ]; do wait -n; done
  # shellcheck disable=SC2086 # the words of a part are its arguments
  (timeout 600 node --import tsx scripts/slide-fit-walk/${parts[$i]} > "$out/$i.txt" 2>&1; echo $? > "$out/$i.code") &
done
wait
failed=0
for i in "${!parts[@]}"; do echo "== ${parts[$i]}"; cat "$out/$i.txt"; [ "$(cat "$out/$i.code")" = 0 ] || { echo "FAIL ended with $(cat "$out/$i.code")"; failed=1; }; done
total=$(cat "$out"/*.txt | sed -nE 's/^([0-9]+) of ([0-9]+) checks run, ([0-9]+) passed, .*$/\1 \2 \3/p' | awk '{r+=$1; e+=$2; p+=$3} END {print e+0, r+0, p+0}')
echo "$e $3: there have to be $want; expected, ran, passed: $total"
[ "$total" = "$want $want $want" ] || failed=1
exit $failed
