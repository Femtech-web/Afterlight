#!/usr/bin/env bash
# Upload the sealed package to Arweave through Turbo, paid from Turbo Credits and signed by a dedicated key with no
# funds (.secrets/arweave-signer.json): the folder under a path manifest (so it also works as `?mirror=`) and the
# deterministic archive. Then check both with scripts/verify/arweave-copy.ts.
#   scripts/deploy/arweave.sh
set -euo pipefail
WALLET=.secrets/arweave-signer.json
TURBO=(npx -y @ardrive/turbo-sdk@2.2.0)
[ "$(shasum -a 256 build/package/afterlight.json | cut -d' ' -f1)" = 32d018f3bbc7d00e9092b13b6e79e04ba8ae6e78b649855c50ad0ea9b49131b9 ] || { echo "build/package is not the sealed release"; exit 1; }
[ "$(find build/package -type f | wc -l | tr -d ' ')" = 114 ] || { echo "build/package does not have exactly the 114 sealed files"; exit 1; }
[ "$(shasum -a 256 build/portable-1.0.1/afterlight-package.tar | cut -d' ' -f1)" = 76b90f96da6687e6651c743a734d060c0f753b4b32e3924843fa5255a92719ce ] || { echo "archive differs"; exit 1; }
"${TURBO[@]}" balance --token ethereum --wallet-file "$WALLET"
"${TURBO[@]}" upload-folder --folder-path build/package --index-file index.html --token ethereum --wallet-file "$WALLET" --max-concurrency 4 > build/arweave-folder.log
"${TURBO[@]}" upload-file --file-path build/portable-1.0.1/afterlight-package.tar --token ethereum --wallet-file "$WALLET" --tags Content-Type application/x-tar > build/arweave-archive.log
node -e '
const fs = require("fs");
const after = (f, label) => JSON.parse(fs.readFileSync(f, "utf8").split(label)[1]);
const folder = after("build/arweave-folder.log", "Uploaded folder:"), file = after("build/arweave-archive.log", "Uploaded file:");
const r = { at: new Date().toISOString(), pathManifest: folder.manifestResponse.id, files: folder.fileResponses.length, archiveTx: file.id, signer: file.owner };
fs.writeFileSync("deployments/arweave.json", JSON.stringify(r, null, 1) + "\n");
console.log(JSON.stringify(r, null, 1));'
