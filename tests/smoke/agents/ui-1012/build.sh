#!/bin/zsh
# Build and run one test: zsh build.sh escape   (writes out/escape.js)
cd "${0:A:h}" && ../../../../node_modules/.bin/esbuild "$1.ts" --bundle --platform=node --log-level=error --loader:.png=empty --loader:.wav=empty --loader:.ogg=empty --loader:.mp3=empty --loader:.css=empty --define:__APP_VERSION__='"test"' --define:import.meta.env.DEV=false --outfile="out/$1.js" && node --no-warnings "out/$1.js" "${@:2}"
