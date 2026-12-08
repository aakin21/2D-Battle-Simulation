#!/bin/zsh
# zsh run.sh [scenario...]: builds the app (build-app.sh) and driver.ts, opens out/app.html#<scenario>
# in headless Chrome for each scenario (default: all) and prints the PASS/FAIL lines; the last line
# is ALL PASS or FAILED. Skipped without Chrome.
DIR="${0:A:h}"; cd "$DIR"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
[ -x "$CHROME" ] || { echo "SKIPPED (no Chrome)"; exit 0; }
zsh build-app.sh || { echo "FAILED (app build)"; exit 1; }
../../../../../node_modules/.bin/esbuild driver.ts --bundle --format=esm --platform=browser --log-level=error --outfile=out/driver.js || { echo "FAILED (driver build)"; exit 1; }
if (( $# )); then SCENARIOS=($@); else SCENARIOS=(measure overlay title keys dos frames firstmenu resume); fi
bad=0
for s in $SCENARIOS; do
  PROFILE=$(mktemp -d)
  start=$SECONDS
  OUT=$("$CHROME" --headless=new --mute-audio --disable-gpu --no-first-run --user-data-dir="$PROFILE" --allow-file-access-from-files --window-size=1400,900 --dump-dom --virtual-time-budget=60000 "file://$DIR/out/app.html#$s" 2>/dev/null |
    sed -n '/<pre id="testlog">/,/<\/pre>/p' | sed -e 's/.*<pre id="testlog">//' -e 's/<\/pre>.*//' -e 's/&lt;/</g' -e 's/&gt;/>/g' -e 's/&quot;/"/g' -e 's/&amp;/\&/g' | grep -v '^BEGIN\|^END\|^$')
  rm -rf "$PROFILE"
  echo "${OUT:-FAILED (no log from Chrome)}" | sed "s/^/[$s] /"
  echo "[$s] took $((SECONDS - start)) s"
  echo "$OUT" | grep -q '^ALL PASS' || bad=1
done
[ $bad = 0 ] && echo "ALL PASS (${#SCENARIOS} scenarios)" || echo "FAILED"
