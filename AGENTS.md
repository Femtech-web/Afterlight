# Notes for agents working in this repo

Afterlight preserves the executable ability to recover assets after a chain's operator and website disappear,
published through TapeOut DeWEB on X Layer. Reference case: Blast's BlastExit claims. Second case: Polygon zkEVM
(preserve an exit, rebuild its claim from Ethereum).

## Layout
- `packages/core`: bytes, keccak, varint, OpenZeppelin-standard Merkle trees, segment codec, manifest.
- `packages/blast`: BlastExit leaf, contracts, redeemer index; `ingest` (Node only) reads blast.io's raw files.
- `packages/engine`: X Layer SiteRegistry reader, RPC pool, resumable publisher, Lifeboat (index format and reader).
- `packages/sdk`: the adapter interface, `recover`/`assess`, `openPackage`; Blast and zkEVM adapters.
- `packages/polygon-zkevm`: zkEVM exit preservation and claim building.
- `packages/cli`: `afterlight` CLI (bundled into the package as `afterlight.mjs`).
- `web/`: the recovery app (Next.js + Tailwind: `app/`, `components/`, `lib/`). `web/build.mjs` runs `next build --webpack`
  and inlines every script and the Tailwind CSS into one self-contained `index.html` (saved copies and the Lifeboat need one file).
- `contracts/evm`: `AfterlightSeal` and X Layer fork tests (own processor, seal, Lifeboat premise).
- `tools/lifeboat.mjs`: the standalone, dependency-free reader (shipped in the package; one chunk on X Layer).
- `independent/`: the clean-room Python verifier and the independent MerkleDistributor adapter.
- `scripts/{verify,bench,build,publish,deploy,walkaway,mirror}`: reproducible evidence and operations.
- `docs/`: start with HOW-IT-WORKS; also format, Lifeboat, guarantees, decisions, runbook, reviews; `docs/results/` holds raw evidence.
- `third_party/tapekit-kernel`: TapeKit's kernel, vendored unmodified (see PROVENANCE.txt).
- `archive/` (git-ignored): the raw blast.io mirror and tarball. `build/` (git-ignored): built packages.

## Rules
- Never spend mainnet funds, publish or seal without the user's explicit approval. Sealing is irreversible.
- Never print or commit keys; `.secrets/` and `private-notes/` stay git-ignored.
- Never send anything to external parties (Blast, Polygon, TapeOut) without approval.
- No bulk crawling of third-party APIs.
- Lean comments; no "Co-Authored-By" trailer in commits.
- Claims in docs must match `docs/results/`. Re-measure rather than repeat old numbers.

## Commands
`npm ci --ignore-scripts` · `npm test` · `npx tsc -p tsconfig.json` · `node --import tsx scripts/build/blast-package.ts` ·
`node --import tsx scripts/build/package.ts` · `(cd contracts/evm && forge test)`

Use Node 22 (nvm) for `scripts/bench/mass-recovery.ts`: under Node 23.5 its worker threads do not inherit tsx.
