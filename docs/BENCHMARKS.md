# Archive engine: measured results

All figures are measured on the full Blast dataset (2,212,140 records, 65 trees) unless stated. Machine: Apple
Silicon laptop, Node 22. X Layer reads are against mainnet nodes; X Layer writes against a local fork of mainnet
(real SiteRegistry code), because nothing has been published yet.

## Encoding (`scripts/bench/format.ts`; every variant round-trips losslessly)

| Encoding of the 65 trees | gzip -9 | Brotli 11 | zstd 19 |
|---|---|---|---|
| Baseline: rows in tree order | 62.54 MB | 60.67 MB | 61.34 MB |
| Columns, tree order | 60.00 MB | 59.52 MB | 59.89 MB |
| Columns, sorted by account | 59.62 MB | 59.02 MB | 59.29 MB |
| **Columns, sorted, prefix-delta accounts (chosen)** | **57.44 MB** | 56.94 MB | 57.23 MB |
| + redeemer dictionary | 57.47 MB | 56.93 MB | 57.27 MB |

- Choice: sorted columns with prefix-delta accounts, gzip. **−8.2%** against the baseline; browsers decompress gzip
  natively, while Brotli's extra 0.5 MB would need a decoder stored on chain.
- No positions are stored: Blast's trees follow OpenZeppelin's StandardMerkleTree order (node = 2L−2−rank(hash)),
  so they are recomputed from the records (checked on all 2,212,140 leaves).
- What remains is close to incompressible: about 20 random-looking bytes per account plus its amounts.
- Not stored: proofs or internal nodes. Storing every node (≈140 MB more) would cut a lookup from ~0.9 MB to ~1 KB
  but more than triple the archive; rebuilding a ~34k-leaf tree locally takes about a second, so we rebuild.

## Package

| | |
|---|---|
| Files | 86: 65 segments, 16 redeemer files, app, CLI, instructions, licence, manifest |
| Bytes | 60,358,344 |
| Largest file | 1,011,199 B (limit 8,400,000) |

## Publishing (X Layer)

| | Value | How |
|---|---|---|
| `putFile`, 24,000 B | 5,490,864 gas (random bytes), 5,535,808 (real segment) | fork |
| `appendChunk`, 24,000 B | 5,246,461–5,365,600 gas | fork |
| Real 961,894 B segment | 41 txs, 215,394,279 gas (224 gas/byte) | fork |
| Rehearsal package, 4,169,187 B | 189 txs, 938,267,673 gas (225 gas/byte), 0 re-plans | fork |
| **All data files (81 files, 60,105,220 B)** | **2,553 txs, 13,461,429,894 gas (224 gas/byte), 0 re-plans; ≈ 0.269 OKB at 0.020 gwei** | fork, full run |
| Read back all 60.1 MB from chain, rebuild 65 roots | 65/65 | fork, full run |
| Re-running a finished publish | 0 transactions; all 81 files recognised as complete in 6 s | fork, full run |
| Pacing | 6 transactions in flight (≈ 32 M gas) | keeps blocks under the OP Stack gas target so the base fee stays at its 0.020 gwei floor |

Fork timings are not representative: each chunk deploys a new storage contract and the fork fetches that address
from X Layer, about 2 s per transaction. Mainnet wall-clock time is measured at publication.

## Reading (X Layer mainnet)

| | Value |
|---|---|
| One 96 KB `readRange` | 0.84–1.37 s (OKX ×2, dRPC) |
| 12 parallel 96 KB reads | 1.68 s on dRPC (684 KB/s), 2.47 s on OKX (466 KB/s) |
| One lookup (one ~0.9 MB segment) | ~10 reads, ~2 s, then a local rebuild |
| TapeKit kernel resolve + verified read of a 164 KB site | 3.5 s |

## Verifying

| | Value |
|---|---|
| Browser lookup (rebuild + 4 checks) | 1.0–2.2 s |
| Browser "Verify all 65 roots" (57.4 MB from a local server, 65 Ethereum checks) | 54 s |
| CLI `verify`, whole package from a folder | 85 files, 65/65 rebuilt, 65/65 accepted on Ethereum, 83 s |
| CLI `verify` straight from an X Layer container (rehearsal package) | 22 files, 2/2 roots, 3.1 s |
| Independent clean-room Python verifier (from FORMAT.md only), whole package offline | 4.7 s on 10 cores |
| TypeScript rebuild of all 65 trees from raw blast.io files | 43 s |
| OpenZeppelin cross-check of all 65 trees | 6 min |
| blast.io tree-file cross-check (4,944,280 nodes) | 51 s |
