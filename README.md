# Afterlight

**Blockchain assets can outlive the infrastructure needed to reach them. Afterlight keeps the way back open.**

Blast's L2 shut down on 4 November 2026. Its recovery contracts on Ethereum still hold **9,261 ETH and 8.85 million DAI**, and they will pay any valid claim forever: Blast gave up all control over them. But every claim needs a Merkle proof, and the data for those proofs (2,212,140 records) was served only by blast.io, whose recovery site Blast says will close in November 2027. At Ethereum block 26,567,189, **14,653 of the 15,236 accounts worth $100 or more (96%) had not claimed: 7,200.96 ETH and 8,253,594 DAI.**

Afterlight preserves the complete, executable ability to recover those funds — the recovery app, all of Blast's records, the proof logic and a pinned manifest — on X Layer through TapeOut, so it keeps working after blast.io, Blast and Afterlight itself are gone.

> Status: package built, verified and rehearsed end to end on an X Layer mainnet fork. Mainnet publication pending approval of the publishing budget. Links below marked *(after publish)* are filled in then.

## Try it

| | |
|---|---|
| Recovery app on TapeOut *(after publish)* | `tape://<id>.2.<cpu>.tape` · gateway `https://<id>-2-<cpu>.tapekit.org/` |
| Check any address without a wallet | open the app, paste the address that held funds on Blast |
| Verify the whole archive yourself | `node afterlight.mjs verify --container <container>` (no install; downloaded from the package) |
| The Walkaway Test | [docs/WALKAWAY.md](docs/WALKAWAY.md) |

## What happens when you check an address

1. Your browser loads the app from X Layer. TapeKit checks every byte against its on-chain SHA-256 and runs no script from anywhere else.
2. The app fetches the one ~0.9 MB file that holds your address's Merkle tree (each tree covers a slice of the address space), checks its SHA-256 against the package manifest, and rebuilds the tree on your device.
3. It shows your **entitlement**, whether it is **already claimed** and what **remains**, read live from Blast's contract on Ethereum.
4. It checks that the rebuilt root is accepted by Blast's contract and **simulates your claim on Ethereum** (`eth_call`, nothing sent).
5. You can inspect the exact **unsigned transaction**, send it from your own wallet, or let a Safe or other smart wallet's approved owner claim for it. Afterlight never asks for a seed phrase, never holds funds and adds no contract between you and Blast's.
6. "Try a forged claim" sends altered claims to Ethereum in simulation: a changed amount, a flipped proof bit, a wrong root, an unapproved sender. Blast's contract rejects every one.

## Evidence

Every number above is reproducible; raw results are in [`docs/results/`](docs/results).

| Claim | How it was checked |
|---|---|
| The archive is complete | All of blast.io's claim files mirrored (12,516 files, 348 MB, [checksums](docs/results/blast-raw-SHA256SUMS), [provenance](docs/results/blast-raw-provenance.json)) |
| All 65 Merkle trees are genuine | Rebuilt from the raw records by five independent methods: our TypeScript, OpenZeppelin's `merkle-tree` with viem, Python, blast.io's own precomputed tree files (4,944,280 nodes, 0 mismatches), and Blast's contract on Ethereum (`roots()` true for 65/65 at [block 26,567,406](docs/results/blast-l1-state.json)) |
| Blast's contracts pay forever | Verified source: no expiry, no sweep; `authority = 0x…dEaD`, unpaused ([state](docs/results/blast-l1-state.json)) |
| Real claims work | Proofs rebuilt from the package simulate successfully on Ethereum; forged ones revert with Blast's own `InvalidProof`, `InvalidRoot`, `InvalidRedeemer` |
| It works with the original infrastructure gone | [Walkaway Test](docs/WALKAWAY.md): clean browser, blast.io and our own hosting blocked (each block proven), recovery succeeds; the browser's own request log shows only X Layer and Ethereum |
| The published copy can't be changed | [Seal fork tests](contracts/evm/test/AfterlightSeal.fork.t.sol) (11/11) against live X Layer state |

## How TapeOut is used

| TapeOut part | Role in Afterlight |
|---|---|
| **DeWEB container** (ERC-6551 account of a TapeOut circuit) | Holds the whole package: app, 65 tree segments, redeemer index, standalone CLI, instructions, manifest |
| **SiteRegistry** | Stores every file in 24 KB chunks with its SHA-256; read with `readRange` by any X Layer node |
| **TapeKit** | Serves the app and data to ordinary browsers, verifying every byte; its kernel (vendored, unmodified) is also used by our tooling |
| **DomainBinding** | Gives the package its on-chain name, renewable by anyone through the seal |
| **The circuit** | A one-gate carrier circuit that owns the container. It decides nothing: no circuit improves recovery guarantees, so we did not invent one |
| **AfterlightSeal** | Takes the circuit NFT for good, so the publisher (us included) can no longer change or remove files, and pins the manifest's SHA-256 so a change made through a TapeOut admin upgrade is detected by any independent verifier |

Why TapeOut rather than conventional hosting, IPFS or Arweave: see [docs/COMPARISON.md](docs/COMPARISON.md). In short, Arweave is cheaper for raw bytes; TapeOut gives the executable package — a page that shells refuse to run with any off-chain script, retrievable with nothing but EVM JSON-RPC, under an on-chain name and a seal nobody controls.

## Reusable recovery infrastructure

| Piece | What it is |
|---|---|
| [Package format](docs/FORMAT.md) | `afterlight-package/1`: canonical manifest, compact tree segments, redeemer index. A clean-room implementation from the spec alone is in `independent/` |
| Archive engine (`packages/engine`) | Resumable, idempotent publisher (re-runs send nothing; partial files resume after their stored bytes are checked), paced to stay under X Layer's block gas target; batched, verified reader with RPC failover |
| CLI (`afterlight.mjs`, shipped inside the package) | `verify`, `lookup`, `fetch`, plus Polygon zkEVM `zkevm-preserve` / `zkevm-claim` |
| Adapters | Blast (`BlastExit`, complete). Polygon zkEVM (preserve an exit now, rebuild its claim later from Ethereum alone; see [docs/POLYGON-ZKEVM.md](docs/POLYGON-ZKEVM.md)) |
| Seal | `contracts/evm/src/AfterlightSeal.sol` |

## Measured

| | Value |
|---|---|
| Archive size | 60.3 MB package (65.6 MB baseline → 57.4 MB of segments after sorted, prefix-delta columns; [benchmarks](docs/BENCHMARKS.md)) |
| Lookup in a browser | ~1–2 s: one ~0.9 MB file, rebuilt locally |
| Full independent verification | 85 files, 65/65 roots rebuilt and accepted on Ethereum in 83 s (CLI) |
| Publishing | 2,553 transactions, 13.46 B gas (224 gas/byte) for all 60.1 MB of data on an X Layer mainnet fork: ≈ 0.27 OKB; re-running sends nothing |

## Limits (stated plainly)

- The package lives on X Layer. If X Layer stops, this copy is unreachable; a second copy elsewhere would verify the same way against Ethereum.
- TapeOut's admin key can upgrade the container logic (and could then rewrite files) and the factory (and could then repoint a name). The seal's pinned manifest makes such a change detectable by `afterlight verify`, not impossible. A SiteRegistry upgrade is refused by TapeKit, the CLI and the app.
- Claims need an Ethereum node and gas; the claim itself is Blast's contract and rules.
- Polygon zkEVM: only exits preserved while Polygon's claimer API exists; full coverage needs Polygon to publish its exit list.

## Reproduce

```
npm ci --ignore-scripts
node --import tsx scripts/verify/rebuild-raw.ts          # 65/65 from raw blast.io files
node --import tsx scripts/verify/oz-crosscheck.ts        # 65/65 with OpenZeppelin
node --import tsx scripts/verify/chunks-crosscheck.ts    # blast.io's precomputed nodes
node --import tsx scripts/verify/l1-state.ts             # Ethereum state at the current block
(cd contracts/evm && forge test)                         # seal fork tests (X Layer RPC)
node --import tsx scripts/walkaway/run.ts --url <app url> --address <0x…>
```

Afterlight is independent and is not affiliated with Blast, Polygon, TapeOut or X Layer. MIT licence.
