#!/bin/bash
# Temporary. database.sh: atonce.mts, versions.mts, and the control: atonce.mts on source whose statement has no limit, where exactly the
# check that is there for the limit has to be red. Leaves this source alone. DATABASE_URL has to have the migrations. BEFORE is the commit without this change.
cd "$(dirname "$0")/../.." || exit 1
work=$(mktemp -d) failed=0
trap 'rm -rf "$work"' EXIT
run() { node --import tsx "$@" 2>&1 || failed=1; }
run scripts/password-walk/atonce.mts
scripts/password-walk/tree.sh "$BEFORE" "$work/before" || exit 1
run scripts/password-walk/versions.mts "$work/before"
scripts/password-walk/tree.sh HEAD "$work/control" || exit 1
sed -i '/setWhere: or(over, lt(rateLimits.count, most)),/d' "$work/control/apps/web/lib/password-tries.ts"
if cmp -s "$work/control/apps/web/lib/password-tries.ts" apps/web/lib/password-tries.ts; then echo "FAIL control: the limit was not taken out"; failed=1; else run scripts/password-walk/atonce.mts "$work/control"; fi
exit $failed
