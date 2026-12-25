#!/bin/bash
# Builds the TEST copy of the pages: same files, but talking to the TEST web app. Re-run after every page change.
set -e
DEV=/home/claude/kravins-order-dev
OLD='AKfycbx-T8fM92q3ZevXZO46Y3syz4xGSy5TbjwF04p35dmgTdwE7araZxSbMkZA3s-26o0j'
NEW='AKfycbyjzuGyaRxJERil_9v3IlyytgYp1aoatMJiA-JMpFE1G3mCEcLxm1EHkiOTzUdej0v4'
rm -rf "$DEV/test"; mkdir "$DEV/test"
for f in "$DEV"/*.html "$DEV"/*.js; do b=$(basename "$f"); sed "s/$OLD/$NEW/g" "$f" > "$DEV/test/$b"; done
sed -i 's/DEV TEST VERSION/LOAD-TEST VERSION/g' "$DEV"/test/*.html
grep -c "$NEW" "$DEV"/test/*.html | tr '\n' ' '; echo; grep -l "$OLD" "$DEV"/test/* || echo "no DEV URL left in test pages"
