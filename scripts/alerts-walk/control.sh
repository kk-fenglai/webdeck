#!/bin/bash
# Temporary. The walk of the new site, on the site from before: red where the words are new, and nowhere else.
out=$(SIDE=after TAG=control- SHOTS=/tmp/control node --import tsx scripts/alerts-walk/walk.mts chromium desktop zh 2>&1)
echo "$out" | grep -E '^(FAIL|checks)' | cut -c1-200 | sed 's/^FAIL/red as it should be:/'
failed=0 n=0
red() { n=$((n+1)); echo "$out" | grep -qF "FAIL control-chromium-desktop-zh: $1" || { echo "FAIL control: not red: $1"; failed=1; }; }
for kind in page slides; do
  red "$kind: the author reads what became of each alert, newest first"
  red "$kind: no code is sent to the browser"
  red "$kind: a colleague who may edit reads the same"
done
for what in "address with test=HTTP 404" "address with test=errcode 93000" "address with error=robot.refused"; do red "account: an $what"; done
for answer in "errcode 310000" "errcode 93000" "http 404"; do red "account: the test message of a robot that answers $answer"; done
[ "$(echo "$out" | grep -c '^FAIL')" = $n ] || { echo "FAIL control: others are red too"; failed=1; }
echo "$out" | grep -qxF "checks (control-chromium-desktop-zh): expected 27, ran 27, passed 15" || { echo "FAIL control: not every check ran"; failed=1; }
[ $failed = 0 ] && echo "control: $n are red, as they should be, and no other"
exit $failed
