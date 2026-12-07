# Afterlight

**Blockchain assets can outlive the infrastructure needed to reach them. Afterlight keeps the way back open.**

Blast's L2 shut down on 4 November 2026. Its recovery contracts on Ethereum still hold **9,261 ETH and 8.85 million DAI**, and they will pay any valid claim forever: Blast gave up all control over them. But every claim needs a Merkle proof, and the data for those proofs (2,212,140 records) was served only by blast.io, whose recovery site Blast says will close in November 2027. At Ethereum block 26,567,189, **14,653 of the 15,236 accounts worth $100 or more (96%) had not claimed: 7,200.96 ETH and 8,253,594 DAI.**

Afterlight preserves the complete, executable ability to recover those funds — the recovery app, all of Blast's records, the proof logic and a pinned manifest — on X Layer through TapeOut, so it keeps working after blast.io, Blast and Afterlight itself are gone.

> Status (2026-12-07): **published on X Layer mainnet** under Afterlight's own processor #494 and verified byte for byte through two operators (manifest `0x9fa286db…3d947bcf0`, 88 files, block 77,870,844; Lifeboat head `0x7a6416b7f003bdcec686e9ebafd68b19946db4e0`). **Not sealed yet**: until the seal, the publisher can still change files (the app says so). Items marked *(after seal)* are filled in then.

## Try it

| | |
|---|---|
| Recovery app on TapeOut | `tape://1.2.494.tape` · gateway [https://1-2-494.tapekit.org/](https://1-2-494.tapekit.org/) · processor `0xeb8fd696dB3659713FDfcd582D676ecFac688fc1` · container `0xC3A96cdAc3DD79F8B7AC679A79FE5bA64e5D5a42` |
| Check any address without a wallet | open the app, paste the address that held funds on Blast (several at once, separated by spaces) |
| Old phone, slow link, or want to audit | `recover.html` in the same package: the emergency page, same checks, no framework (123 KB). Through TapeKit's gateway, open the site first and follow "lightweight version" (the gateway installs its verifying service worker from the site's root) |
| Before signing | `node afterlight.mjs check-tx tx.json --from 0xYou`: refuses any change to destination, value, chain, function, amounts, redeemers or proof; both pages run the same check before your wallet sees the transaction |
| Public nodes busy or blocked | `?xrpc=URL1,URL2&erpc=URL&mirror=URL` (or "Use your own nodes"): your own nodes and any copy of the package folder; everything is still checked |
| Verify the whole archive yourself | `node afterlight.mjs verify --container 0xC3A96cdAc3DD79F8B7AC679A79FE5bA64e5D5a42` (no install; downloaded from the package) |
| The Walkaway Test | [docs/WALKAWAY.md](docs/WALKAWAY.md) |
| If TapeOut's site store, names or gateway change or vanish | the **recovery card** *(after seal)*: one `curl` fetches the 10.2 KB reader from its own data contract on X Layer, `node lifeboat.mjs --processor … --manifest … --serve` rebuilds, checks and serves the whole app ([LIFEBOAT](docs/LIFEBOAT.md)) |
| A portable copy of everything | the package folder or its deterministic archive; checks with Ethereum alone and the card's manifest hash |
| If X Layer is unreachable | a **recovery capsule** saved earlier (~2 KB): `node afterlight.mjs capsule FILE`, Ethereum only |

## What happens when you check an address

1. Your browser loads the app from X Layer. TapeKit checks every byte against its on-chain SHA-256. The app is one self-contained file (Next.js and Tailwind, inlined at build time) that loads nothing from any other host; the build fails if it would. (TapeKit's public gateway is served through Cloudflare, which requests its analytics beacon at the gateway level; a saved copy or the Lifeboat reader does not involve the gateway at all.)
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
| The published copy can't be changed by us | [Seal fork tests](contracts/evm/test/AfterlightSeal.fork.t.sol) (13/13) on Afterlight's own processor, against live X Layer state |
| The original bytes survive TapeOut upgrades | On chain: after the container rewrites and removes a file and SiteRegistry's code is deleted, the original chunks are unchanged and still readable (fork test); end to end: [Lifeboat demo](docs/results/lifeboat/) |
| Verifiers catch implementation bugs | [Mutation tests](docs/results/mutants/): 15 emulated defects in our own implementation, each with every hash kept consistent. The independent verifier catches 12; ours catches 15 after two fixes the test exposed |

## How TapeOut is used

| TapeOut part | Role in Afterlight |
|---|---|
| **DeWEB container** (ERC-6551 account of a TapeOut circuit) | Holds the whole package: app, 65 tree segments, redeemer index, standalone CLI, instructions, manifest |
| **SiteRegistry** | Stores every file in 24 KB chunks with its SHA-256; read with `readRange` by any X Layer node |
| **TapeKit** | Serves the app and data to ordinary browsers, verifying every byte; its kernel (vendored, unmodified) is also used by our tooling |
| **DomainBinding** | Gives the package its on-chain name, renewable by anyone through the seal |
| **Own processor** | "Afterlight", created for this package with supply cap 1: its single transistor was burned by the tape-out, so it can only ever have circuit #1 and nobody can tape out a look-alike under it |
| **The circuit** | A one-gate carrier circuit that owns the container. It decides nothing: no circuit improves recovery guarantees, so we did not invent one |
| **AfterlightSeal** | Takes the circuit NFT for good, so the publisher (us included) can no longer change or remove files. Pins the manifest's SHA-256 and the **Lifeboat** index of every file's immutable chunk contracts, so a change made through a TapeOut admin upgrade is detected and the original bytes stay recoverable |

Why TapeOut rather than conventional hosting, IPFS or Arweave: see [docs/COMPARISON.md](docs/COMPARISON.md). In short, Arweave is cheaper for raw bytes; TapeOut gives the executable package — a page that shells refuse to run with any off-chain script, retrievable with nothing but EVM JSON-RPC, under an on-chain name and a seal nobody controls.

## Reusable recovery infrastructure

| Piece | What it is |
|---|---|
| [Package format](docs/FORMAT.md) | `afterlight-package/1`: canonical manifest, compact tree segments, redeemer index. A clean-room implementation from the spec alone is in `independent/` |
| Archive engine (`packages/engine`) | Resumable, idempotent publisher (re-runs send nothing; partial files resume after their stored bytes are checked), paced to stay under X Layer's block gas target; batched, verified reader with RPC failover |
| CLI (`afterlight.mjs`, shipped inside the package) | `verify`, `lookup`, `fetch` (from a folder, SiteRegistry, or the Lifeboat), `capsule`, plus Polygon zkEVM `zkevm-preserve` / `zkevm-claim` |
| SDK (`packages/sdk`) | One adapter interface and a shared `recover` that enforces destination, value, chain, sender, fresh status and simulation for every protocol ([docs/ADAPTERS.md](docs/ADAPTERS.md)) |
| Adapters | Blast (`BlastExit`, complete). Polygon zkEVM (personal capsules: preserve an exit now, claim later from Ethereum alone; [docs/POLYGON-ZKEVM.md](docs/POLYGON-ZKEVM.md)). Both run through the same SDK |
| Lifeboat (`packages/engine/src/lifeboat.ts`) | Works for any DeWEB site: index its chunk contracts, pin the index, recover with `eth_getCode` alone |
| Seal | `contracts/evm/src/AfterlightSeal.sol` |

## Measured

| | Value |
|---|---|
| Archive size | 60.3 MB package (65.6 MB baseline → 57.4 MB of segments after sorted, prefix-delta columns; [benchmarks](docs/BENCHMARKS.md)) |
| Lookup in a browser | ~1–2 s: one ~0.9 MB file, rebuilt locally |
| Full independent verification | 85 files, 65/65 roots rebuilt and accepted on Ethereum in 9.4 s (CLI, worker threads; 72.7 s before, same machine) |
| Publishing | 2,553 transactions, 13.46 B gas (224 gas/byte) for all 60.1 MB of data on an X Layer mainnet fork: ≈ 0.27 OKB; re-running sends nothing |

## Limits (stated plainly)

- The package lives on X Layer. If X Layer stops, this copy is unreachable; a second copy elsewhere would verify the same way against Ethereum.
- TapeOut's admin keys can upgrade SiteRegistry, the container logic and the factory. That can change what the normal path serves; it cannot change the chunk contracts or the seal. Such a change is detected (pinned manifest) and the original package stays recoverable through the Lifeboat ([docs/UPGRADEABILITY.md](docs/UPGRADEABILITY.md)).
- The seal does not stop those upgrades. It stops us, and anyone holding the circuit, from changing files.
- Claims need an Ethereum node and gas; the claim itself is Blast's contract and rules.
- Polygon zkEVM: only exits preserved while Polygon's claimer API exists; full coverage needs Polygon to publish its exit list. We found no practical way to rebuild that list from Ethereum alone ([why](docs/POLYGON-ZKEVM.md)).
- Afterlight does not make every asset recoverable; a protocol must meet the [prerequisites](docs/ADAPTERS.md).

## Understand it

- [How it works](docs/HOW-IT-WORKS.md): every component, simply put first, then the mechanism and the code
- [Guarantees](docs/GUARANTEES.md): each promise, how it is checked, negative tests, remaining assumptions
- [Decisions](docs/DECISIONS.md): what we chose, what we rejected, and the evidence
- [Lifeboat](docs/LIFEBOAT.md), [Upgradeability](docs/UPGRADEABILITY.md), [Transaction security](docs/TX-SECURITY.md), [Engineering review](docs/ENGINEERING-REVIEW.md)

## Reproduce

```
npm ci --ignore-scripts
node --import tsx scripts/verify/rebuild-raw.ts          # 65/65 from raw blast.io files
node --import tsx scripts/verify/oz-crosscheck.ts        # 65/65 with OpenZeppelin
node --import tsx scripts/verify/chunks-crosscheck.ts    # blast.io's precomputed nodes
node --import tsx scripts/verify/l1-state.ts             # Ethereum state at the current block
(cd contracts/evm && forge test)                         # own processor, seal and Lifeboat fork tests (X Layer RPC)
npm test                                                 # format, Lifeboat, capsule and SDK unit tests
node --import tsx scripts/verify/mutants.ts              # mutation tests against both verifiers
node --import tsx scripts/adapters/recover-both.ts       # Blast and Polygon zkEVM through one SDK (read-only)
node --import tsx scripts/lifeboat/fork-demo.ts          # break SiteRegistry / rewrite files on a fork, recover via the Lifeboat
node --import tsx scripts/lifeboat/fresh-bootstrap.ts    # a new user with only the recovery card rebuilds everything
scripts/lifeboat/portable-export.sh                      # the whole package as one archive, checked without X Layer
scripts/bench/verify-modes.sh                            # like-for-like verification timing
node --import tsx scripts/walkaway/run.ts --url <app url> --address <0x…>
```

Afterlight is independent and is not affiliated with Blast, Polygon, TapeOut or X Layer. MIT licence.
