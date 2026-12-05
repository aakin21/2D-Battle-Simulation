#!/bin/zsh
# Bundles the real app (src/main.ts, DEV on so window.sim exists) and index.html into out/ for headless Chrome
cd "${0:A:h}"
REPO=../../../../..
$REPO/node_modules/.bin/esbuild $REPO/src/main.ts --bundle --format=esm --platform=browser --log-level=error \
  --loader:.png=dataurl --loader:.wav=dataurl --loader:.ogg=dataurl --loader:.mp3=dataurl --loader:.ttf=dataurl --loader:.woff=dataurl --loader:.woff2=dataurl \
  --define:__APP_VERSION__='"test"' --define:import.meta.env.DEV=true --outfile=out/app.js || exit 1
sed -e 's#<script type="module" src="/src/main.ts"></script>#<link rel="stylesheet" href="app.css"><script type="module" src="app.js"></script><script type="module" src="driver.js"></script><pre id="testlog"></pre>#' $REPO/index.html > out/app.html
