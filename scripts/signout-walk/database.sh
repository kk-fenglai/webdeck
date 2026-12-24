#!/bin/bash
# Temporary. database.sh [pg | neon | control]...: atonce.mts and versions.mts with these drivers, and the control: atonce.mts on source
# without the comparison of versions, where exactly the checks that are there for it have to be red. Leaves this source alone.
# DATABASE_URL has to have the migrations. MAIN is the commit of main that production runs.
cd "$(dirname "$0")/../.." || exit 1
MAIN=${MAIN:-6c986b7206878bc278cf75e6e955088862b9a7fb}
work=$(mktemp -d) failed=0
trap 'rm -rf "$work"' EXIT
run() { node --import tsx "$@" 2>&1 || failed=1; }
[ $# -gt 0 ] || set -- pg neon control
for what in "$@"; do
  if [ "$what" = control ]; then
    scripts/signout-walk/tree.sh HEAD "$work/control" || exit 1
    file=$work/control/apps/web/lib/tenant.ts
    sed -i 's/return u && (u\.sessionVersion ?? 0) === session\.sessionVersion ? u : null;/return u ?? null;/' "$file"
    if cmp -s "$file" apps/web/lib/tenant.ts; then echo "FAIL control: the comparison was not taken out"; failed=1; continue; fi
    for driver in pg neon; do run scripts/signout-walk/atonce.mts $driver "$work/control"; done
  else
    [ -d "$work/main" ] || scripts/signout-walk/tree.sh "$MAIN" "$work/main" || exit 1
    run scripts/signout-walk/atonce.mts "$what"
    run scripts/signout-walk/versions.mts "$what" "$work/main"
  fi
done
exit $failed
