#!/bin/zsh
# The front end (CASES 29, 2026-11-22): the title screen, Match setup, the Sandbox, the pause menu,
# the AI connections card, the attract battle and the hints, in the real app in headless Chrome
# driven through the DevTools protocol (frontend.ts). Builds the app twice into out/frontend/
# (static/: DEV off, the published demo's case, no AI server; dev/: DEV on, window.sim), a copy of
# the dev page without the attract battle's canvas (noattract.html, the baseline of the hash
# check), the test-only replay fixtures (frontend-fixture.ts: a SYNTHETIC battle, never shipped)
# and the driver, which serves it all on 127.0.0.1, fakes openrouter.ai inside Chrome and runs fake
# AI bridges. No real AI service, openrouter.ai, Ollama or the ports 5173 / 8642 are reached.
# Screenshots go to out/redesign/shots/. Usage: zsh frontend.sh [repo] [scenario…] (skipped
# without Chrome); the last line is ALL PASS or FAILED.
DIR="${0:A:h}"
cd "$DIR"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
[ -x "$CHROME" ] || { echo "SKIPPED (no Chrome)"; exit 0; }
REPO=${1:-../..}
REPO=${REPO:A}
(( $# )) && shift
[ -f "$REPO/index.html" ] || { echo "FAILED (no repository at $REPO)"; exit 1; }
E=$REPO/node_modules/.bin/esbuild
O=out/frontend
rm -rf $O && mkdir -p $O/static $O/dev out/redesign/shots
for mode in static dev; do
  DEV=false; [ $mode = dev ] && DEV=true
  $E $REPO/src/main.ts --bundle --format=esm --platform=browser --log-level=error \
    --loader:.png=dataurl --loader:.wav=dataurl --loader:.ogg=dataurl --loader:.mp3=dataurl --loader:.ttf=dataurl --loader:.woff=dataurl --loader:.woff2=dataurl \
    --define:__APP_VERSION__='"test"' --define:import.meta.env.DEV=$DEV --outfile=$O/$mode/app.js || { echo "FAILED (app build, $mode)"; exit 1; }
  sed -e 's#<script type="module" src="/src/main.ts"></script>#<link rel="stylesheet" href="app.css"><script type="module" src="app.js"></script>#' $REPO/index.html > $O/$mode/app.html
done
# The same page without the attract battle (FrontEnd makes none without its canvas)
sed -e 's#<canvas id="attract-canvas" aria-hidden="true"></canvas>#<div id="attract-canvas"></div>#' $O/dev/app.html > $O/dev/noattract.html
grep -q '<div id="attract-canvas">' $O/dev/noattract.html || { echo "FAILED (noattract page)"; exit 1; }
# The attract battle alone (Attract.ts and everything it imports), with its module graph: what it
# runs, for the structural checks (attractcode)
$E $REPO/src/ui/Attract.ts --bundle --format=esm --platform=browser --log-level=error \
  --loader:.png=empty --loader:.css=empty --define:import.meta.env.DEV=false \
  --metafile=$O/attract-meta.json --outfile=$O/attract.js || { echo "FAILED (attract build)"; exit 1; }
$E frontend-fixture.ts --bundle --platform=node --log-level=error --alias:@repo=$REPO --outfile=$O/fixture.js || { echo "FAILED (fixture build)"; exit 1; }
node --no-warnings $O/fixture.js $O >/dev/null || { echo "FAILED (fixtures)"; exit 1; }
$E frontend.ts --bundle --format=esm --platform=node --log-level=error --alias:@repo=$REPO --outfile=$O/driver.mjs || { echo "FAILED (driver build)"; exit 1; }
node --no-warnings $O/driver.mjs "$DIR/$O" "$REPO" "$DIR/out/redesign/shots" "$@"
