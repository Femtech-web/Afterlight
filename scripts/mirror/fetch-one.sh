#!/bin/bash
# fetch-one.sh OUT CONTRACT RELPATH -> mirrors https://blast.io/claims/contract-N/RELPATH, logs "relpath status bytes utc"
out="$1/contract-$2/$3"
mkdir -p "$(dirname "$out")"
res=$(curl -s -m 60 --retry 4 --retry-delay 3 -A 'Mozilla/5.0' -o "$out" -w '%{http_code} %{size_download}' "https://blast.io/claims/contract-$2/$3")
case "$res" in 200*) ;; *) rm -f "$out" ;; esac
echo "$3 $res $(date -u +%FT%TZ)" >> "$1/contract-$2/fetch.log"
