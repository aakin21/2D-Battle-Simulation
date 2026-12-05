#!/bin/zsh
# CASES 28.2: the AI bridge from the page in the real app in headless Chrome. Builds the app twice
# into out/bridge-chrome/ (static/: DEV off, as the published demo is built, no AI server; dev/:
# DEV on, window.sim for the match round), the bridge's bundle in the repository (npm run
# bridge:build: dist-bridge/, ignored) and bridge-chrome.ts, which serves the app on 127.0.0.1, runs
# the REAL bridge program on a free port with a FAKE OpenAI-compatible server behind it, fake
# bridges for crafted statuses, and drives Chrome through the DevTools protocol. Screenshots go to
# out/bridge-chrome/shots/. Usage: zsh bridge-chrome.sh [repo] (skipped without Chrome)
DIR="${0:A:h}"
cd "$DIR"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
[ -x "$CHROME" ] || { echo "SKIPPED (no Chrome)"; exit 0; }
REPO=${1:-../..}
REPO=${REPO:A}
[ -f "$REPO/index.html" ] || { echo "FAILED (no repository at $REPO)"; exit 1; }
E=$REPO/node_modules/.bin/esbuild
O=out/bridge-chrome
rm -rf $O && mkdir -p $O/static $O/dev $O/shots
for mode in static dev; do
  DEV=false; [ $mode = dev ] && DEV=true
  $E $REPO/src/main.ts --bundle --format=esm --platform=browser --log-level=error \
    --loader:.png=dataurl --loader:.wav=dataurl --loader:.ogg=dataurl --loader:.mp3=dataurl --loader:.ttf=dataurl --loader:.woff=dataurl --loader:.woff2=dataurl \
    --define:__APP_VERSION__='"test"' --define:import.meta.env.DEV=$DEV --outfile=$O/$mode/app.js || { echo "FAILED (app build, $mode)"; exit 1; }
  sed -e 's#<script type="module" src="/src/main.ts"></script>#<link rel="stylesheet" href="app.css"><script type="module" src="app.js"></script>#' $REPO/index.html > $O/$mode/app.html
done
(cd $REPO && npm run bridge:build --silent) || { echo "FAILED (bridge build)"; exit 1; }
$E bridge-chrome.ts --bundle --format=esm --platform=node --log-level=error --outfile=$O/driver.mjs || { echo "FAILED (driver build)"; exit 1; }
node --no-warnings $O/driver.mjs "$DIR/$O" "$REPO"
