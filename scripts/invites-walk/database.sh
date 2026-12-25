#!/bin/bash
# Temporary. database.sh: atonce.mts, versions.mts, and the control: atonce.mts on source that does not lock the invitation, where exactly the
# check that is there for the lock has to be red. Leaves this source alone. DATABASE_URL has to have the migrations. BEFORE is the commit without this change.
cd "$(dirname "$0")/../.." || exit 1
work=$(mktemp -d) failed=0
trap 'rm -rf "$work"' EXIT
run() { node --import tsx "$@" 2>&1 || failed=1; }
run scripts/invites-walk/atonce.mts
scripts/invites-walk/tree.sh "$BEFORE" "$work/before" || exit 1
run scripts/invites-walk/versions.mts "$work/before"
scripts/invites-walk/tree.sh HEAD "$work/control" || exit 1
sed -i 's/findInvite(tx, token, user, true)/findInvite(tx, token, user)/' "$work/control/apps/web/lib/workspace.ts"
if cmp -s "$work/control/apps/web/lib/workspace.ts" apps/web/lib/workspace.ts; then echo "FAIL control: the lock was not taken out"; failed=1; else run scripts/invites-walk/atonce.mts "$work/control"; fi
exit $failed
