#!/usr/bin/env bash
# Like-for-like timing of `afterlight verify`: the same package, machine and network, sequential vs parallel,
# offline (local computation only) vs online (plus 65 Ethereum roots() calls). Three interleaved rounds.
set -euo pipefail
PKG=${1:-build/package}
OUT=docs/results/verify-modes.json
echo "{\"machine\": \"$(sysctl -n machdep.cpu.brand_string 2>/dev/null || uname -m), $(sysctl -n hw.ncpu 2>/dev/null) cores\", \"node\": \"$(node -v)\", \"package\": \"$PKG\", \"runs\": [" > $OUT
first=1
for round in 1 2 3; do
  for mode in "--sequential --offline" "--offline" "--sequential" ""; do
    s=$(node "$PKG/afterlight.mjs" verify --dir "$PKG" $mode 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(JSON.stringify({ok:j.ok,seconds:j.seconds,roots:j.rootsRebuilt,accepted:j.rootsAcceptedOnEthereum}))})')
    [ $first -eq 1 ] && first=0 || echo "," >> $OUT
    echo "{\"round\": $round, \"mode\": \"${mode:-parallel online}\", \"result\": $s}" >> $OUT
    echo "round $round ${mode:-parallel online}: $s"
  done
done
echo "]}" >> $OUT
