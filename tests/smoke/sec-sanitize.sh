#!/bin/zsh
# Builds sec-panels-dump.ts and sec-sanitize.ts and runs sec-sanitize.html in headless Chrome;
# prints its log (skipped without Chrome)
DIR="${0:A:h}"
cd "$DIR"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
[ -x "$CHROME" ] || { echo "SKIPPED (no Chrome)"; exit 0; }
E=../../node_modules/.bin/esbuild
$E sec-panels-dump.ts --bundle --platform=node --log-level=error --loader:.png=empty --loader:.wav=empty --loader:.ogg=empty --loader:.mp3=empty --loader:.css=empty --define:__APP_VERSION__='"test"' --define:import.meta.env.DEV=false --outfile=out/sec-panels-dump.js &&
  node --no-warnings out/sec-panels-dump.js >/dev/null || { echo "FAILED (sec-panels-dump)"; exit 1; }
$E sec-sanitize.ts --bundle --platform=browser --log-level=error --outfile=out/sec-sanitize.js || exit 1
PROFILE=$(mktemp -d)
OUT=$("$CHROME" --headless=new --mute-audio --disable-gpu --no-first-run --user-data-dir="$PROFILE" --allow-file-access-from-files --dump-dom --virtual-time-budget=4000 "file://$DIR/sec-sanitize.html" 2>/dev/null |
  sed -n '/<pre id="log">/,/<\/pre>/p' | sed -e 's/.*<pre id="log">//' -e 's/<\/pre>.*//' -e 's/&lt;/</g' -e 's/&gt;/>/g' -e 's/&quot;/"/g' -e 's/&amp;/\&/g' | grep -v '^$')
rm -rf "$PROFILE"
echo "${OUT:-FAILED (Chrome gave no log)}"
