#!/bin/bash
# Mirror blast.io's precomputed tree chunk files: trees/<tree>/<chunk>.bin, 64 chunks per tree.
OUT=$1; H=$(dirname "$0")/fetch-one.sh
for c in 1 2; do
  n=$(python3 -I -c "import json,sys; print(len(json.load(open(sys.argv[1]))['trees']))" "$OUT/contract-$c/manifest.json")
  for t in $(seq 0 $((n-1))); do for k in $(seq 0 63); do echo "trees/$t/$k.bin"; done; done | xargs -P 6 -n 1 "$H" "$OUT" "$c"
done
echo DONE >> "$OUT/trees.done"
