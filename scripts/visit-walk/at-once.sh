#!/bin/bash
# Temporary. Runs at-once.mts, then twice more with one of the two locks taken out of the source, where it has to fail at what that lock is for.
cd "$(dirname "$0")/../.." || exit 1
notify=apps/web/lib/notify.ts visits=apps/web/lib/visits.ts keep=$(mktemp -d) failed=0
cp $notify $visits "$keep"
restore() { cp "$keep/notify.ts" $notify; cp "$keep/visits.ts" $visits; }
trap restore EXIT
walk() { node --import tsx scripts/visit-walk/at-once.mts 2>&1; }

walk || failed=1
without() { # <file> <what has to fail>...
  local file=$1 out code what right=1; shift
  [ "$(grep -c pg_advisory_xact_lock "$file")" = 1 ] || { echo "FAIL control: $file has not one lock"; failed=1; return; }
  sed -i /pg_advisory_xact_lock/d "$file"
  out=$(walk); code=$?; restore
  [ $code != 0 ] && grep -q "^checks (at once): expected 14, ran 14" <<< "$out" || right=0
  for what in "$@"; do grep -qF "FAIL at once: $what" <<< "$out" || right=0; done
  if [ $right = 1 ]; then echo "ok   control: without the lock in $file this fails:"; grep FAIL <<< "$out" | sed 's/^FAIL/     red:/'
  else echo "FAIL control: without the lock in $file it does not fail as it has to"; tail -30 <<< "$out"; failed=1; fi
}
without $notify "70 openings: exactly 60 alerts are sent" "70 clicks: exactly 60 alerts are sent"
without $visits "one opening: from"
exit $failed
