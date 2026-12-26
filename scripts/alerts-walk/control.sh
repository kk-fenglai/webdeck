#!/bin/bash
# Temporary. The walk of the new site, on the site from before: red at the free page's record, and nowhere else.
out=$(SIDE=after TAG=control- SHOTS=/tmp/control node --import tsx scripts/alerts-walk/walk.mts chromium desktop zh 2>&1)
echo "$out" | grep -E '^(FAIL|checks)' | cut -c1-160 | sed 's/^FAIL/red as it should be:/'
failed=0
for what in "page: the author sees every alert, newest first, with why it was not sent" "page: a colleague who may edit sees the same" "page: opened with no alert, it says there is none"; do
  echo "$out" | grep -qF "FAIL control-chromium-desktop-zh: $what " || { echo "FAIL control: not red: $what"; failed=1; }
done
echo "$out" | grep -qxF "checks (control-chromium-desktop-zh): expected 18, ran 18, passed 15" || { echo "FAIL control: not these three alone"; failed=1; }
[ $failed = 0 ] && echo "control: these three are red and the other 15 are not"
exit $failed
