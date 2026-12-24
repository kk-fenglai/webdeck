#!/bin/bash
# Temporary. Runs taken.mts with both database drivers, then once more with each after the line that tells a taken address from
# other errors is out of the route, where it has to fail at what that line is for and nowhere else.
cd "$(dirname "$0")/../.." || exit 1
route=apps/web/app/api/account/confirm-email/route.ts keep=$(mktemp) failed=0
cp $route "$keep"
restore() { cp "$keep" $route; }
trap restore EXIT
walk() { node --import tsx scripts/access-walk/taken.mts "$1" 2>&1; }

for driver in pg neon; do walk $driver || failed=1; done
sed -i '/alreadyTaken(e, "users_email_unique")/d' $route
if cmp -s $route "$keep"; then echo "FAIL control: the line was not taken out"; failed=1; else
  for driver in pg neon; do
    out=$(walk $driver)
    if grep -q "^checks (taken, $driver): expected 13, ran 13, passed 12$" <<< "$out" && grep "^FAIL" <<< "$out" | grep -qF "between the check and the change: the page says so"; then
      echo "ok   control ($driver): without the line this fails:"; grep "^FAIL" <<< "$out" | cut -c1-260 | sed 's/^FAIL/     red:/'
    else echo "FAIL control ($driver): without the line it does not fail as it has to"; tail -30 <<< "$out" | cut -c1-400; failed=1; fi
  done
fi
exit $failed
