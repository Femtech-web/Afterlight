# Archive engine: measured results

All figures are measured on the full Blast dataset (2,212,140 records, 65 trees) unless stated. Machine: Apple
Silicon laptop, Node 22. X Layer reads are against mainnet nodes. Publishing costs were first measured on a local fork of mainnet (real
SiteRegistry code); the package has since been published on mainnet (see [RUNBOOK](RUNBOOK.md)).

## Own TapeOut identity (X Layer mainnet fork, `contracts/evm/test/AfterlightProcessor.fork.t.sol`)

| Step | Cost |
|---|---|
| `createCPU` (processor "Afterlight", supply cap 1, mint price 0) | 0.10 BEM, 0 OKB, 694,390 gas |
| 1 NAND transistor | 0.01 BEM (protocol fee), 0 OKB |
| Tape out the one-gate carrier circuit | 0.0013 OKB |
| Open the container | 0.08 OKB |

## Capsules

| | |
|---|---|
| Personal recovery capsule (Blast, a Safe with three redeemers) | 1,823 bytes; checks offline, then Ethereum only |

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
| Same 164 KB file, one stream, SiteRegistry `readRange` vs Lifeboat `eth_getCode` of its 7 chunks (median of 5) | OKX 595 vs 562 ms · X Layer RPC 2,081 vs 1,394 ms · dRPC 346 vs 1,121 ms ([raw](results/lifeboat/mainnet-read-bench.json)) |

The Lifeboat path is about as fast as the normal one; which is quicker depends on the provider at that moment. dRPC
refuses JSON-RPC batches of more than three requests, so the reader splits a refused batch and retries.

## Mass recovery (`scripts/bench/mass-recovery.ts`, Node 22)

Each simulated user runs the real recovery code in a worker thread: open the Lifeboat index, recover the manifest and
their own ~0.9 MB tree through `eth_getCode`, rebuild the root, then ask Ethereum whether the root is accepted, whether
the account has claimed, and simulate a call. 32 users per worker. The X Layer and Ethereum providers are **local mock
servers serving the real package** with configured rate limits, capacity, errors, outages and lies.
"Legacy" is the original round-robin reader; "improved" is the adaptive pool with integrity retries (D20).

**Evidence class: observed on this machine against simulated providers.** It says how the reader behaves under these
conditions, not what public providers can carry.

| Scenario | Users | Legacy success | Improved success | Improved p50 / p95 / p99 (s) |
|---|---|---|---|---|
| healthy | 1 / 100 / 1,000 | 100 / 100 / 98.4% | 100 / 100 / 100% | 0.9 · 16.5 / 16.6 / 16.7 · 10.0 / 12.1 / 15.1 |
| one X Layer provider lies (every response) | 1 / 100 / 1,000 | 0 / 0 / 0.2% | 100 / 100 / 100% | 1.2 · 7.0 / 7.3 / 7.3 · 7.7 / 12.7 / 19.2 |
| one X Layer provider down | 1 / 100 / 1,000 | 100 / 100 / 78.6% | 100 / 100 / 100% | 0.9 · 7.0 / 7.1 / 7.2 · 10.0 / 19.2 / 20.7 |
| congested (rate limits, small capacity) | 1 / 100 / 1,000 | 100 / 37 / 3.3% | 100 / 100 / 99.9% | 1.6 · 9.7 / 11.8 / 12.5 · 23.6 / 29.8 / 32.3 |
| combined: one down, one lying, the only honest one rate-limited (200 req/s, 16 at once, 5% errors); Ethereum 20% errors + rate limit | 1 / 100 / 1,000 | 0 / 0 / 0% | 100 / 100 / **97.6%** | 2.7 · 22.8 / 27.3 / 29.5 · 104 / 293 / 349 |

In the combined 1,000-user run, the first version of the improved reader recovered only **47.7%**: every failure was a
correct refusal of corrupted data, but it gave up after two passes while the one honest provider was overloaded
(87,034 HTTP 429). The integrity retry now keeps retrying providers that only failed transiently, with growing pauses,
for up to 5 minutes (`withIntegrity`, two new unit tests). Same conditions afterwards: **97.6%**. The remaining 2.4%
are refusals after that budget, still with nothing wrong accepted; trying again later succeeds. Overload turns into
waiting: p99 rose from 118 s to 349 s. Raw: `docs/results/mass-recovery-2026-12-06T22-*.json`,
`mass-recovery-2026-12-06T23-49-06-210Z.json` (before) and `mass-recovery-2026-12-07T00-04-03-128Z.json` (after).

Three capacities are separate:

| | Evidence class | Figure |
|---|---|---|
| Discovery and preparation (finding a claim, rebuilding the proof) | observed | runs on the user's device: 0.12–0.27 s of computation per user with the WASM core (0.74 s when 100 simulated users shared this machine's cores; 0.9–1.3 s with the old JavaScript tree); no shared server |
| Artifact retrieval (X Layer reads) | simulated | above; about 10–16 requests and ~2 MB per user when healthy |
| Ethereum settlement | modeled | one claim ≈ 99,037 gas (`eth_estimateGas`, proof depth 15); block gas limit 60,000,000 → ≈600 claims per full block. All 14,653 unclaimed accounts worth ≥ $100 would fit in ~25 full blocks, or ~8 hours at 1% of each block; ≈0.000012 ETH each at a 0.12 gwei base fee (block 26,574,582) |
| Public RPC providers under 1,000+ simultaneous users | **untested** | not load-tested on purpose (no load on public infrastructure); users can add their own nodes |

## Verifying

| | Value |
|---|---|
| Browser lookup (rebuild + 4 checks) | 1.0–2.2 s |
| Browser "Verify all 65 roots" (57.4 MB from a local server, 65 Ethereum checks) | 54 s |
| CLI `verify`, whole package from a folder, same machine and network ([raw](results/verify-modes.json)) | original code: 46.3 s computation, 72.7 s with the 65 Ethereum checks one by one; current: **9.4 s** both ways (8 worker threads; Ethereum checks run alongside) |
| CLI `verify` straight from an X Layer container (rehearsal package) | 22 files, 2/2 roots, 3.1 s |
| Independent clean-room Python verifier (from FORMAT.md only), whole package offline | 4.7 s on 10 cores |
| TypeScript rebuild of all 65 trees from raw blast.io files | 43 s |
| OpenZeppelin cross-check of all 65 trees | 6 min |
| blast.io tree-file cross-check (4,944,280 nodes) | 51 s |
