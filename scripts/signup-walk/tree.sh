#!/bin/bash
# Temporary. tree.sh <commit> <new directory>: the site's source at that commit, with the packages that are installed here.
set -e
here=$(cd "$(dirname "$0")/../.." && pwd)
mkdir "$2"
git -C "$here" archive "$1" | tar -x -C "$2"
cmp "$here/package-lock.json" "$2/package-lock.json"
mkdir -p "$2/node_modules/@webdeck"
for e in "$here"/node_modules/* "$here"/node_modules/.bin; do
  case "${e##*/}" in web|@webdeck) ;; *) ln -s "$e" "$2/node_modules/";; esac
done
ln -s ../../packages/deck "$2/node_modules/@webdeck/deck"; ln -s ../apps/web "$2/node_modules/web"
# only the helper of the tests, which runs the site's actions as a browser would
cp "$here/apps/web/lib/test-session.ts" "$2/apps/web/lib/test-session.ts"
