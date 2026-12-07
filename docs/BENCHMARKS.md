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

Each simulated user runs the real recovery code in a worker thread (8 workers × 32 users at a time): open the Lifeboat
index, recover the manifest and their own ~0.9 MB tree, rebuild the root, then ask Ethereum whether the root is
accepted, whether the account has claimed, and simulate a call. Providers are **local mock servers serving the real
package** with configured rate limits (per call), capacity, errors, outages and lies.
"Old" is the original round-robin reader; "current" is the adaptive pool with integrity retries; "mirror" is current
plus one mirror (a copy of the package folder, itself rate-limited and corrupting 5% of its responses), tried first and
verified by SHA-256, with X Layer as the fallback.

**Evidence class: observed on this machine against simulated providers.** It shows how the readers behave under these
conditions, not what public providers can carry. Final runs, identical conditions, 2026-12-07:

| Scenario | Users | Old | Current | Current + mirror |
|---|---|---|---|---|
| healthy | 1,000 | 95.7% · p50 41.9 s · p99 54.7 s | 100% · 7.3 / 12.4 s · 11 req, 1.9 MB | 100% · 5.1 / 12.8 s · 6 req, 1.1 MB |
| healthy | 10,000 | not run | 100% · 7.7 / 17.8 s · 10 req, 1.9 MB | 100% · 6.6 / 18.6 s · 5 req, 1.0 MB |
| combined: one X Layer node down, one lying, the only honest one at 200 calls/s, 16 at once, 5% errors; Ethereum 20% errors + rate limit | 1,000 | **0%** | **97.1%** · p50 110 s · p99 345 s · 319 req, 8.4 MB · 177,670 HTTP 429 | **100%** · p50 4.8 s · p99 27 s · 9 req, 1.1 MB · 26 HTTP 429 |
| combined | 10,000 | not run | not run (modeled below) | **100%** · p50 3.2 s · p95 21.6 s · p99 163 s · 15 req, 1.3 MB |

Earlier runs at 1, 100 and 1,000 users for the healthy, liar, down and congested cases: old 0–100% depending on the
failure, current 99.9–100% (`docs/results/mass-recovery-2026-12-06T22-*.json`).

**What limits the hardest case, and what changed it.** Under combined failures every user depends on one honest node
allowing 200 calls/s, and a user needs about 45 calls, so 1,000 users need at least about four minutes of that node,
whatever the client does. The first version of the current reader gave up after two passes (47.7%); waiting longer
raised that to 97.6% but only turned overload into delay (p99 349 s), which is **tolerance, not capacity**. (A later
rule that dropped a node "that never answered" counted HTTP 429 replies as no answer and fell to 86.2%; corrected: any
HTTP reply counts as reachable, 97.1%.) Capacity came from **independent, verified sources**: with one mirror, 1,000
users succeed in a median 4.8 s, X Layer sees almost no traffic, and 10,000 users run at 100%; the long p99 at 10,000
comes from the 5% of mirror responses that were corrupted and sent those users back to the single rate-limited node.
At 10,000 users without a mirror, the same arithmetic gives **at least ~38 minutes** of that node's time (modeled, not
run). The remaining failures in every run are refusals of corrupted or unavailable data; none accepted wrong data.

| Per user (current reader) | Value |
|---|---|
| Computation on the device (WASM core) | 0.11–0.29 s (1.1–1.3 s with the old JavaScript tree) |
| Download | ~1.9 MB from X Layer as hex JSON-RPC (0.9 MB of data); ~1.0 MB from a mirror |
| Requests | 10–11 healthy; 5–6 with a mirror |
| Memory | the benchmark process peaked at 2.6–5.5 GB for 256 simultaneous simulated users, roughly 10–20 MB each |

Evaluated and not done: **address-specific partial retrieval** (fetch only the part of a tree around one address)
would cut a user's download from ~0.9 MB to tens of KB, but it needs leaves addressable by tree position, a new
package format, and republishing 60 MB (~0.27 OKB); the mirror path gives more capacity without changing the sealed
format. **Browser workers**: computation is 0.1–0.2 s, so not needed.

| Capacity | Evidence class | Figure |
|---|---|---|
| Discovery and preparation (finding a claim, rebuilding the proof) | observed | on the user's device; no shared server |
| Artifact retrieval (X Layer, mirrors) | simulated | above |
| Ethereum settlement | modeled | [settlement-model.json](results/settlement-model.json): one claim ≈ 99,037 gas; with ETH at $1,500, today's 0.12 gwei base fee makes 986,085 records worth claiming ($25.6M) and settling all of them would take ~1,096 h at 1% of the block gas target, ~44 h at 25%; at 100 gwei only 72,729 records are worth claiming but they hold $24.6M, ~81 h at 1%. The 16,566 accounts worth ≥ $100 need about 18% of one hour's target. **By count, Ethereum can become the bottleneck under congestion; by value it is unlikely to** |
| Public RPC providers under thousands of simultaneous users | **untested** | not load-tested on purpose; users can add their own nodes and mirrors |

## Slow links, revisits and cut connections

See [slow-link.json](results/slow-link.json) (observed: a local server throttled to ~50 KB/s with 400 ms per request,
fresh browser profiles, real Ethereum reads).

## Pages handing a transaction to a wallet

[wallet-handoff.json](results/wallet-handoff.json) (observed with a mock wallet that starts on the wrong chain; nothing
signed or sent): both pages request the account, switch the wallet to Ethereum mainnet, and hand over exactly one
transaction to BlastExit, value 0, chain 1, which `checkClaimTx` accepts independently.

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
