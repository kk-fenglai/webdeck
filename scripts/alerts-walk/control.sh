#!/bin/bash
# Temporary. The walk of the new site, on the site from before: red at the free page's record, and nowhere else.
out=$(SIDE=after TAG=control- SHOTS=/tmp/control node --import tsx scripts/alerts-walk/walk.mts chromium desktop zh 2>&1)
echo "$out" | grep -E '^(FAIL|checks)' | cut -c1-160 | sed 's/^FAIL/red as it should be:/'
red=$(echo "$out" | grep '^FAIL' | sed -E 's/^FAIL [^:]*: ([^:]*: .{0,24}).*/\1/' | sort)
want=$(printf '%s\n' "page: a colleague who may edit s" "page: opened with no alert, it " "page: the author sees every ale" | sort)
[ "$red" = "$want" ] && echo "control: 3 red, as expected" || { echo "FAIL control:"; echo "$red"; exit 1; }
