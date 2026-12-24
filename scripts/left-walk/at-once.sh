#!/bin/bash
# Temporary. Runs at-once.mts, then a part of it twice more with something taken out of the source, where it has to fail at what that is for:
# the transaction around a removal, and an alert's reading the channels before the people.
cd "$(dirname "$0")/../.." || exit 1
workspace=apps/web/lib/workspace.ts notify=apps/web/lib/notify.ts keep=$(mktemp -d) failed=0
cp $workspace $notify "$keep"
restore() { cp "$keep/workspace.ts" $workspace; cp "$keep/notify.ts" $notify; }
trap restore EXIT
walk() { node --import tsx scripts/left-walk/at-once.mts "$@" 2>&1; }

walk || failed=1
control() { # <what was taken out> <its file> <the part it is for> <its checks> <what has to fail>...
  local name=$1 file=$2 part=$3 checks=$4 out code right=1; shift 4
  cmp -s "$file" "$keep/$(basename "$file")" && { echo "FAIL control: $name was not taken out of $file"; failed=1; return; }
  out=$(walk "$part"); code=$?; restore
  [ $code != 0 ] && grep -q "^checks (at once): expected $checks, ran $checks," <<< "$out" || right=0
  for what in "$@"; do grep -qF "FAIL at once: $what" <<< "$out" || right=0; done
  if [ $right = 1 ]; then echo "ok   control: without $name this fails:"; grep ^FAIL <<< "$out" | cut -c1-150 | sed 's/^FAIL/     red:/'
  else echo "FAIL control: without $name it does not fail as it has to"; tail -40 <<< "$out" | cut -c1-400; failed=1; fi
}
sed -i '/^export async function leaveOrg/,/^}/ { s/await withTransaction(async (tx) => {/const { db } = await import("@\/lib\/db"); await (async (tx: Db) => {/; s/^  });$/  })(db);/ }' $workspace
control "the transaction" $workspace fails 13 "fails at api_tokens: nothing is lost" "fails at department_members: nothing is lost" "fails at deck_permissions: nothing is lost" "fails at notify_channels: nothing is lost"
sed -i -E 's/^  const channels = await (db\.select\(\)\.from\(notifyChannels\).*);$/  const asked = \1.then((rows) => rows);/; s/^  const owner = people\.find/  const channels = await asked;\n&/' $notify
control "the order of the two readings" $notify between 1 "kept while the alert looks up who to tell"
exit $failed
