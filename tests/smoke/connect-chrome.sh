#!/bin/zsh
# CASES 25.x: "Connect with OpenRouter" in the real app in headless Chrome. Builds the app as the
# static site is built (src/main.ts, DEV off: no AI server) into out/connect-chrome/, then
# connect-chrome.ts drives Chrome through the DevTools protocol, with every request to
# openrouter.ai answered by a fake inside Chrome (skipped without Chrome)
DIR="${0:A:h}"
cd "$DIR"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
[ -x "$CHROME" ] || { echo "SKIPPED (no Chrome)"; exit 0; }
REPO=../..
E=$REPO/node_modules/.bin/esbuild
O=out/connect-chrome
mkdir -p $O
$E $REPO/src/main.ts --bundle --format=esm --platform=browser --log-level=error \
  --loader:.png=dataurl --loader:.wav=dataurl --loader:.ogg=dataurl --loader:.mp3=dataurl --loader:.ttf=dataurl --loader:.woff=dataurl --loader:.woff2=dataurl \
  --define:__APP_VERSION__='"test"' --define:import.meta.env.DEV=false --outfile=$O/app.js || { echo "FAILED (app build)"; exit 1; }
sed -e 's#<script type="module" src="/src/main.ts"></script>#<link rel="stylesheet" href="app.css"><script type="module" src="app.js"></script>#' $REPO/index.html > $O/app.html
$E connect-chrome.ts --bundle --format=esm --platform=node --log-level=error --outfile=$O/driver.mjs || { echo "FAILED (driver build)"; exit 1; }
node --no-warnings $O/driver.mjs "$DIR/$O"
