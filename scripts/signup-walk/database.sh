#!/bin/bash
# Temporary. database.sh: atonce.mts, and the control: atonce.mts on source that does not lock the account, where exactly the check that is
# there for the lock has to be red. Leaves this source alone. DATABASE_URL has to have the migrations.
cd "$(dirname "$0")/../.." || exit 1
work=$(mktemp -d) failed=0
trap 'rm -rf "$work"' EXIT
run() { node --import tsx "$@" 2>&1 || failed=1; }
run scripts/signup-walk/atonce.mts
scripts/signup-walk/tree.sh HEAD "$work/control" || exit 1
sed -i 's/\.from(users)\.where(eq(users\.id, m\.user\.id))\.for("update")/.from(users).where(eq(users.id, m.user.id))/' "$work/control/apps/web/app/(admin)/settings/token-actions.ts"
if cmp -s "$work/control/apps/web/app/(admin)/settings/token-actions.ts" "apps/web/app/(admin)/settings/token-actions.ts"; then echo "FAIL control: the lock was not taken out"; failed=1; else run scripts/signup-walk/atonce.mts "$work/control"; fi
exit $failed
