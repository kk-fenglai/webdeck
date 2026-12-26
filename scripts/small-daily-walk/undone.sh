#!/bin/bash
# Temporary. Takes each of the four changes back to how fix/upload-status has it. The tests stay, and have to go red.
#   undone.sh tests      each change on its own, against its tests
#   undone.sh code       all four at once, for a build that the browser then walks through
#   undone.sh walk       that walk, which has to find each of the four
base=fb941d945bbf864c14a0e15310cbaacb1d8f28a7
export TSX_TSCONFIG_PATH=$PWD/apps/web/tsconfig.json
title="apps/web/lib/first-turn.ts apps/web/lib/publish.ts"
styles="apps/web/components/theme-grid.tsx"
moq="apps/web/app/(admin)/knowledge/page.tsx|apps/web/lib/knowledge/cards.ts|apps/web/lib/guides.ts|apps/web/lib/i18n/dict/knowledge.ts"
bar="apps/web/components/studio/studio-shell.tsx apps/web/components/studio/more-menu.tsx apps/web/lib/i18n/dict/deck.ts"
back() { git checkout -q "$base" -- "$@" || exit 2; }
failed=0
red() { # <change> <a test that has to fail> <test file>...
  local name=$1 want=$2; shift 2
  node --no-wasm-code-gc --import tsx --test --test-reporter=tap "$@" > /tmp/undone.txt 2>&1
  local code=$?
  echo "== $name taken back: exit $code"; grep -E '^\s*not ok' /tmp/undone.txt; grep -E '^# (tests|pass|fail) ' /tmp/undone.txt
  if [ $code = 0 ] || ! grep -E '^\s*not ok' /tmp/undone.txt | grep -qF "$want"; then echo "FAIL $name: \"$want\" did not go red"; tail -30 /tmp/undone.txt; failed=1; fi
  git checkout -q HEAD -- apps
}
case $1 in
tests)
  git fetch -q --depth 1 origin "$base"
  back $title; red "the title" "a title the request names is the page's name" apps/web/lib/asked-title.test.ts apps/web/lib/publish.test.ts
  rm apps/web/public/themes/vellum.jpg; red "Vellum's picture" "every theme in the picker has a picture that is there" apps/web/lib/ui/theme-pictures.test.ts
  back $styles; rm apps/web/public/themes/vellum.jpg; red "the styles" "every theme in the picker has a picture that is there" apps/web/lib/ui/theme-pictures.test.ts
  IFS='|' read -ra files <<< "$moq"; back "${files[@]}"; red "起订量" "the product cards say 起订量 in Chinese and MOQ in English" apps/web/lib/knowledge/moq-wording.test.ts
  back apps/web/lib/guides.ts; red "起订量 in the guide" "no Chinese text of the interface or its guides says MOQ" apps/web/lib/knowledge/moq-wording.test.ts
  back $bar; red "the top bar" "the button that opens the tools says so in words" apps/web/lib/ui/studio-bar.test.ts apps/web/lib/studio-publish.test.ts
  exit $failed;;
code)
  git fetch -q --depth 1 origin "$base"
  IFS='|' read -ra files <<< "$moq"; back $title $styles $bar "${files[@]}"
  rm apps/web/public/themes/vellum.jpg apps/web/lib/asked-title.test.ts apps/web/lib/ui/theme-pictures.test.ts
  git status --short;;
walk)
  scripts/small-daily-walk/parts.sh 146 "chromium zh" "chromium en" > /tmp/undone.txt 2>&1 && { echo "FAIL the walk passes without the four changes"; failed=1; }
  grep -E '^(FAIL|checks|all parts)' /tmp/undone.txt | cut -c1-260
  for lang in zh en; do for want in "the top bar of slides on a phone: new, 360 wide: the buttons say their words" "the styles: on the home page: eleven styles, and no broken picture" "a title asked for by name, slides: the project has that name"; do
    grep -qF "FAIL chromium-$lang: $want" /tmp/undone.txt || { echo "FAIL not found ($lang): $want"; failed=1; }
  done; done
  # English said MOQ before too
  for want in "the product cards name it" "so does the guide"; do grep -qF "FAIL chromium-zh: the minimum order in the knowledge base: $want" /tmp/undone.txt || { echo "FAIL not found: $want"; failed=1; }; done
  [ $failed = 0 ] && echo "each of the four is found when it is taken back"
  exit $failed;;
esac
