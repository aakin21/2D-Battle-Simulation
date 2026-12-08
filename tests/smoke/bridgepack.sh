#!/bin/zsh
# The AI bridge as one command (CASES 30, 32): `npm run build` packs dist/ai-bridge.tgz
# (scripts/pack-bridge.mjs); served like the published site, on 127.0.0.1 at a free port,
# `npx <address>/ai-bridge.tgz` starts the bridge from an empty folder, with no clone. Since
# 2026-11-22 the package declares the Claude Agent SDK (its only dependency), which npx installs
# from the npm registry (a few hundred MB the first time: it carries Claude Code's program; later
# runs use npm's cache). It is only loaded: no AI service and no Ollama is asked (LOCAL_LLM_URL
# points at a closed port, no request is made). Codex is the codex found on PATH (CASES 35.1): a
# fake one first on PATH here, never run. The one command opens the demo connected to the bridge
# (CASES 35.2): a fake opener first on PATH records it; no real browser is ever opened. The bundled
# file alone (no node_modules) still starts, with Claude and Codex off.
#   zsh bridgepack.sh [repo]
set -u
HERE=${0:A:h}
REPO=${1:-$HERE/../..}
pass=0; fail=0
check() { if [[ $2 == ok ]]; then pass=$((pass+1)); else fail=$((fail+1)); echo "FAIL  $1  ($3)"; fi }
port() { python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])' }

(cd $REPO && node scripts/pack-bridge.mjs >/dev/null 2>&1)
TGZ=$REPO/dist/ai-bridge.tgz
[[ -s $TGZ ]] && check 'P1 the build step writes dist/ai-bridge.tgz' ok '' || check 'P1 the build step writes dist/ai-bridge.tgz' no 'missing'
LIST=$(tar -tzf $TGZ 2>/dev/null | sort | tr '\n' ' ')
[[ $LIST == 'package/ package/ai-bridge.mjs package/package.json ' || $LIST == 'package/ai-bridge.mjs package/package.json ' ]] && check 'P2 the package holds the bundled file and its package.json, nothing else' ok '' || check 'P2 the package holds the bundled file and its package.json, nothing else' no "$LIST"
SIZE=$(stat -f %z $TGZ 2>/dev/null || stat -c %s $TGZ)
(( SIZE < 60000 )) && check 'P3 it is small (under 60 KB; the SDKs are not in it)' ok '' || check 'P3 it is small (under 60 KB; the SDKs are not in it)' no "$SIZE"
PKG=$(tar -xzOf $TGZ package/package.json 2>/dev/null)
RANGE=$(node -e 'console.log(require(process.argv[1]).devDependencies["@anthropic-ai/claude-agent-sdk"])' $REPO/package.json)
DEPS=$(print -r -- "$PKG" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const p=JSON.parse(s);console.log(JSON.stringify([p.dependencies,p.optionalDependencies]))})')
[[ $DEPS == "[{\"@anthropic-ai/claude-agent-sdk\":\"$RANGE\"},null]" ]] && check 'P2b its package.json: the Claude Agent SDK as its only dependency (the repository'"'"'s range); the Codex SDK is not installed by default (~400 MB)' ok '' || check 'P2b its package.json: the Claude Agent SDK as its only dependency' no "$DEPS"

WORK=$(mktemp -d); SITE=$WORK/site; RUN=$WORK/run; mkdir -p $SITE $RUN
cp $TGZ $SITE/
SP=$(port); BP=$(port)
(cd $SITE && python3 -m http.server $SP --bind 127.0.0.1 >/dev/null 2>&1) &
SRV=$!
sleep 1
T0=$SECONDS
# A fake codex (never run: only found) and a fake opener (open on macOS, xdg-open elsewhere) first
# on PATH; the opener records its arguments
FAKE=$WORK/fakebin; mkdir -p $FAKE
NODE=$(command -v node)
printf '#!/bin/sh\nexit 99\n' > $FAKE/codex
for o in open xdg-open; do printf '#!%s\nrequire("node:fs").appendFileSync(%s, JSON.stringify(process.argv.slice(2)) + "\\n")\n' "$NODE" "'$WORK/opened.txt'" > $FAKE/$o; done
chmod +x $FAKE/*
(cd $RUN && PATH=$FAKE:$PATH LOCAL_LLM_URL=http://127.0.0.1:9/v1 OPENROUTER_API_KEY= ANTHROPIC_API_KEY= GEMINI_API_KEY= CODEX_PATH= BRIDGE_OPEN= npx --yes http://127.0.0.1:$SP/ai-bridge.tgz --port $BP > $WORK/out.txt 2>&1) &
NPX=$!
# A first run downloads the SDKs: up to 10 minutes
for i in {1..1200}; do grep -q "Listening on" $WORK/out.txt 2>/dev/null && break; sleep 0.5; done
echo "INFO  npx started the bridge in $((SECONDS - T0)) s"
grep -q "Listening on http://127.0.0.1:$BP" $WORK/out.txt && check 'P4 npx <site>/ai-bridge.tgz from an empty folder starts the bridge on the given port' ok '' || check 'P4 npx <site>/ai-bridge.tgz from an empty folder starts the bridge on the given port' no "$(head -5 $WORK/out.txt)"
STATUS=$(curl -s -m 5 http://127.0.0.1:$BP/api/bridge)
[[ $STATUS == *'"bridge":true'* && $STATUS == *'"claude":true'* ]] && check 'P5 it answers its status; Claude on (the SDK npx installed was loaded; no key: the Claude Code sign-in)' ok '' || check 'P5 it answers its status; Claude on (the SDK npx installed was loaded)' no "$STATUS"
[[ $STATUS == *'"codex":{"available":true}'* ]] && grep -q '  Codex          found: your Codex sign-in on this computer' $WORK/out.txt && check 'P5b the same one command runs Codex: a codex on PATH is found (nothing else installed for it); the report says so (2026-11-22, CASES 35.1)' ok '' || check 'P5b the same one command runs Codex: a codex on PATH is found' no "$STATUS $(grep Codex $WORK/out.txt)"
grep -q '  Claude         your Claude Code sign-in on this computer' $WORK/out.txt && check 'P5c its startup report says Claude runs through the Claude Code sign-in' ok '' || check 'P5c its startup report says Claude runs through the Claude Code sign-in' no "$(grep Claude $WORK/out.txt)"
for i in {1..50}; do [[ -s $WORK/opened.txt ]] && break; sleep 0.1; done
[[ $(cat $WORK/opened.txt 2>/dev/null) == "[\"https://aakin21.github.io/2D-Battle-Simulation/?ai=http://127.0.0.1:$BP\"]" ]] && grep -q 'Opened the demo in your browser, connected to this bridge.' $WORK/out.txt && check 'P5d the one command opens the demo with this bridge as its AI server (the opener got exactly that link, once) and says so (CASES 35.2)' ok '' || check 'P5d the one command opens the demo with this bridge as its AI server' no "$(cat $WORK/opened.txt 2>/dev/null) | $(grep -i open $WORK/out.txt)"
[[ -z $(ls -A $RUN) ]] && check 'P6 nothing is written into the folder it was started from' ok '' || check 'P6 nothing is written into the folder it was started from' no "$(ls -A $RUN)"
pkill -f "ai-bridge.mjs --port $BP" 2>/dev/null; pkill -f "battle-ai-bridge --port $BP" 2>/dev/null; kill $NPX $SRV 2>/dev/null
pkill -f "http.server $SP" 2>/dev/null
sleep 0.5
curl -s -m 2 http://127.0.0.1:$BP/api/bridge >/dev/null && check 'P7 the bridge is stopped afterwards' no 'still answering' || check 'P7 the bridge is stopped afterwards' ok ''
# npx keeps what it installed in a folder of its cache named after the package's address, which
# has this run's port: ~800 MB with the SDKs' programs. Measured, then removed (npm's own package
# cache stays, so the next run installs from it without downloading)
NPXDIR=$(grep -l "127.0.0.1:$SP/ai-bridge.tgz" "$(npm config get cache)"/_npx/*/package.json 2>/dev/null | head -1)
if [[ -n $NPXDIR ]]; then
  NPXDIR=${NPXDIR:h}
  echo "INFO  installed by npx: $(du -sh $NPXDIR/node_modules 2>/dev/null | cut -f1) ($(ls $NPXDIR/node_modules | wc -l | tr -d ' ') packages); removed again"
  rm -rf $NPXDIR
fi

# The bundled file alone, as someone who downloaded only ai-bridge.mjs: no SDK can be loaded
ALONE=$WORK/alone; mkdir -p $ALONE
tar -xzOf $TGZ package/ai-bridge.mjs > $ALONE/ai-bridge.mjs
AP=$(port)
(cd $ALONE && LOCAL_LLM_URL=http://127.0.0.1:9/v1 PATH=/usr/bin:/bin $NODE ai-bridge.mjs --port $AP --no-open > $WORK/alone.txt 2>&1) &
ALN=$!
for i in {1..40}; do grep -q "Listening on" $WORK/alone.txt 2>/dev/null && break; sleep 0.25; done
ASTATUS=$(curl -s -m 5 http://127.0.0.1:$AP/api/bridge)
[[ $ASTATUS == *'"claude":false'* && $ASTATUS == *'"codex":{"available":false'* ]] && grep -q '  Claude         off: Claude models need the Claude Agent SDK' $WORK/alone.txt && check 'P8 the bundled file alone (no SDK beside it) still starts: Claude and Codex off, with a message' ok '' || check 'P8 the bundled file alone (no SDK beside it) still starts: Claude and Codex off, with a message' no "$ASTATUS $(head -8 $WORK/alone.txt)"
kill $ALN 2>/dev/null; pkill -f "ai-bridge.mjs --port $AP" 2>/dev/null
rm -rf $WORK
(( fail == 0 )) && echo "ALL PASS ($pass)" || echo "FAILED ($pass passed, $fail failed)"
