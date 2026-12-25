#!/bin/bash
# Temporary. red.sh <preview|box> <built>: without that scroll exactly its own check of the walk is red on a desktop; the phone's are listed.
case $1 in preview) want="what was taken back is in view in the preview";; box) want="and the box is scrolled there";; *) exit 2;; esac
bad=0
for size in desktop phone; do
  node --import tsx scripts/advanced-undo-walk/walk.mts chromium $size "$2" > "/tmp/red-$1-$size.txt" 2>&1
  red=$(grep '^FAIL' "/tmp/red-$1-$size.txt"); n=$(printf '%s' "$red" | grep -c .)
  echo "without the scroll of the $1, $size: $n red; $(tail -1 "/tmp/red-$1-$size.txt")"; printf '%s\n' "$red" | cut -c1-300
  [ $size = desktop ] && { [ "$n" = 1 ] && printf '%s' "$red" | grep -qF "$want" || bad=1; }
done
exit $bad
