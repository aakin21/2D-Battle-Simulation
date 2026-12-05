#!/bin/zsh
# CASES 23.5: the page's shortcuts and the menu's text fields in headless Chrome. Bundles the real
# app (src/main.ts, DEV on so window.sim exists) and textkeys.ts into out/textkeys/, opens
# index.html with them and prints the log (skipped without Chrome)
DIR="${0:A:h}"
cd "$DIR"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
[ -x "$CHROME" ] || { echo "SKIPPED (no Chrome)"; exit 0; }
REPO=../..
E=$REPO/node_modules/.bin/esbuild
O=out/textkeys
mkdir -p $O
$E $REPO/src/main.ts --bundle --format=esm --platform=browser --log-level=error \
  --loader:.png=dataurl --loader:.wav=dataurl --loader:.ogg=dataurl --loader:.mp3=dataurl --loader:.ttf=dataurl --loader:.woff=dataurl --loader:.woff2=dataurl \
  --define:__APP_VERSION__='"test"' --define:import.meta.env.DEV=true --outfile=$O/app.js || { echo "FAILED (app build)"; exit 1; }
$E textkeys.ts --bundle --format=esm --platform=browser --log-level=error --outfile=$O/textkeys.js || { echo "FAILED (test build)"; exit 1; }
sed -e 's#<script type="module" src="/src/main.ts"></script>#<link rel="stylesheet" href="app.css"><script type="module" src="app.js"></script><script type="module" src="textkeys.js"></script><pre id="testlog">NOT RUN</pre>#' $REPO/index.html > $O/app.html
PROFILE=$(mktemp -d)
OUT=$("$CHROME" --headless=new --mute-audio --disable-gpu --no-first-run --user-data-dir="$PROFILE" --allow-file-access-from-files --window-size=1400,900 --dump-dom --virtual-time-budget=30000 "file://$DIR/$O/app.html" 2>/dev/null |
  sed -n '/<pre id="testlog">/,/<\/pre>/p' | sed -e 's/.*<pre id="testlog">//' -e 's/<\/pre>.*//' -e 's/&lt;/</g' -e 's/&gt;/>/g' -e 's/&quot;/"/g' -e 's/&amp;/\&/g' | grep -v '^BEGIN\|^END\|^$')
rm -rf "$PROFILE"
echo "${OUT:-FAILED (Chrome gave no log)}"
