#!/usr/bin/env bash
# The whole package as one portable, deterministic archive, then checked in an empty folder with X Layer, TapeKit,
# GitHub and blast.io unreachable: only Ethereum and the manifest hash from the recovery card are used.
#   scripts/lifeboat/portable-export.sh [package dir] [out dir]
set -euo pipefail
PKG=${1:-build/fork-package}
OUT=${2:-build/portable}
rm -rf "$OUT" && mkdir -p "$OUT/restored"
MANIFEST=0x$(shasum -a 256 "$PKG/afterlight.json" | cut -d' ' -f1)
python3 -I - "$PKG" "$OUT/afterlight-package.tar" <<'PY'
import os, sys, tarfile
src, dst = sys.argv[1], sys.argv[2]
paths = sorted(os.path.relpath(os.path.join(d, f), src) for d, _, fs in os.walk(src) for f in fs)
with tarfile.open(dst, "w", format=tarfile.USTAR_FORMAT) as t:
    for p in paths:
        ti = t.gettarinfo(os.path.join(src, p), arcname=p)
        ti.mtime, ti.uid, ti.gid, ti.uname, ti.gname, ti.mode = 0, 0, 0, "", "", 0o644
        with open(os.path.join(src, p), "rb") as f: t.addfile(ti, f)
PY
TAR_SHA=$(shasum -a 256 "$OUT/afterlight-package.tar" | cut -d' ' -f1)
tar -xf "$OUT/afterlight-package.tar" -C "$OUT/restored"
export XLAYER_RPC=https://xlayer.invalid AFTERLIGHT_BLOCK=xlayer.tech,okx.com,drpc.org,tapekit.org,github.com,githubusercontent.com,blast.io
V=$(node "$OUT/restored/afterlight.mjs" verify --dir "$OUT/restored" --pinned "$MANIFEST" --show-hosts 2>"$OUT/verify.err")
L=$(node "$OUT/restored/afterlight.mjs" lookup 0x007fee34d1095c8b6be44a9030bf6305ea366848 --dir "$OUT/restored" --show-hosts 2>"$OUT/lookup.err")
node -e '
const [v,l,tarSha,man,bytes]=process.argv.slice(1); const V=JSON.parse(v), L=JSON.parse(l);
const r={at:new Date().toISOString(), archiveSha256:"0x"+tarSha, archiveBytes:Number(bytes), manifestSha256FromCard:man,
 verify:{ok:V.ok,pinnedMatches:V.pinnedMatches,rootsRebuilt:V.rootsRebuilt,rootsAcceptedOnEthereum:V.rootsAcceptedOnEthereum,seal:V.seal,seconds:V.seconds},
 claim:{simulation:L.simulation,to:L.unsignedTransaction.to}, hosts:{verify:require("fs").readFileSync(process.argv[6]+"/verify.err","utf8").match(/hosts contacted: (.*)/)?.[1], lookup:require("fs").readFileSync(process.argv[6]+"/lookup.err","utf8").match(/hosts contacted: (.*)/)?.[1]}};
r.pass=V.ok&&V.pinnedMatches===true&&V.rootsAcceptedOnEthereum===65&&String(L.simulation).startsWith("ok");
require("fs").writeFileSync("docs/results/lifeboat/portable-export.json",JSON.stringify(r,null,1)); console.log(JSON.stringify(r,null,1));
' "$V" "$L" "$TAR_SHA" "$MANIFEST" "$(stat -f%z "$OUT/afterlight-package.tar")" "$OUT"
