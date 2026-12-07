# Afterlight

**Blockchain recovery should not disappear with the app or organisation that provided it.**

When a blockchain or app shuts down, its users' money is often still claimable from a contract on Ethereum, but only
with data and a website that the operator stops running. Afterlight is reusable recovery infrastructure that outlives
the app: it preserves the claim data, the logic that rebuilds proofs and the recovery app itself on **X Layer through
TapeOut**, so anyone can still check and claim, with no server and nobody's permission.

**Blast is the first complete, independently verified case.** Blast's L2 shut down on 4 November 2026. Its BlastExit
contracts on Ethereum still hold about 9,260 ETH and 8.8 million DAI (live figure in the app) and pay any valid claim
forever, but every claim needs a Merkle proof built from 2,212,140 records that only blast.io served. Afterlight
preserved every record, checked all 65 trees against the roots Blast's contract accepts, and published them on X Layer
mainnet with the app, an emergency page, a CLI, an SDK and these docs.

> **Release 1.0.1 on X Layer mainnet:** `tape://1.2.494.tape` · [https://1-2-494.tapekit.org/](https://1-2-494.tapekit.org/)
> (lightweight page: `/?lite`). Processor `0xeb8fd696dB3659713FDfcd582D676ecFac688fc1` (Afterlight's own, #494),
> container `0xC3A96cdAc3DD79F8B7AC679A79FE5bA64e5D5a42`. Manifest `0x32d018f3bbc7d00e9092b13b6e79e04ba8ae6e78b649855c50ad0ea9b49131b9`
> (114 files, verified through two operators at block 77,902,095). The live page always says whether it is sealed.

## Use it

| You are | Start here |
|---|---|
| **Someone with funds on Blast** | Open the app → *Recover* → paste your address. You see what you can claim, a proof rebuilt on your device, Ethereum's own simulation and the exact transaction in plain words; save a 2 KB recovery capsule; claim from your own wallet. No seed phrase, no fee, no Afterlight server. *Try it with a real Blast account (read-only)* needs no wallet at all. |
| **A wallet or app developer** | The app's *Developers* page runs the SDK live. Install: `npm install afterlight-sdk` or `sdk/afterlight-sdk.mjs` from the package on X Layer; runnable example `examples/wallet-integration.mjs`. [SDK guide](docs/SDK.md) |
| **A protocol or ecosystem team** | [Protocol onboarding](docs/PROTOCOLS.md): data → adapter → package → validation against your contract → TapeOut → Lifeboat, seal, card. An adapter for a protocol we never saw was built independently from the spec alone (27/27 checks). |
| **A TapeOut developer** | The app's *Lifeboat* page inspects any TapeOut site live (COIN-OP pre-filled) and rebuilds its files from their chunk contracts. [Lifeboat guide](docs/LIFEBOAT.md) |
| **A reviewer or judge** | The app's *Check our claims* page runs the Walkaway Test in your browser, each check labelled live, simulated-in-browser or recorded. [Guarantees and evidence](docs/GUARANTEES.md) |

Everything above also works from the package itself, with no GitHub and no Afterlight host: the 11 KB reader
`lifeboat.mjs` rebuilds the whole package from any X Layer node, and `afterlight.mjs` (Node 22, no install) verifies it
against Ethereum.

## What we achieved, and how you can check it

| Claim | Evidence | Class |
|---|---|---|
| The archive is Blast's complete data | All of blast.io's claim files mirrored; all 65 trees rebuilt five independent ways (ours, OpenZeppelin, Python, blast.io's 4,944,280 precomputed nodes, Blast's `roots()` on Ethereum) | observed |
| The package is on X Layer mainnet as published | Every file read back byte for byte through two independent operators; Lifeboat index read back through chunk contracts | observed, mainnet |
| A stranger can rebuild it from two values | The 11 KB reader rebuilt the whole release from the card values in 163 s; its CLI rebuilt all 65 trees and Ethereum accepted every root | observed, mainnet |
| Real claims still work with Blast's site gone | A fresh browser, blast.io and every Afterlight host blocked, recovered a real claim through TapeOut's gateway in 27 s; forged claims rejected by Blast's own contract | observed, mainnet |
| Several failures at once | SiteRegistry gone, a lying node first, a dead node, the only honest node slow and rate-limited, page from a saved file: reader, CLI, app and emergency page recover; no honest data / missing chunk / no Ethereum → refused, with a reason | fork-based fault injection |
| Recovery at scale | 1,000 users under combined failures: original reader 0%, current 97.1%, with one verified mirror 100% (median 4.8 s); 10,000 users with a mirror 100% | simulated providers |
| Ethereum settlement | By value, unlikely to bottleneck; by count it can under congestion ([model](docs/results/settlement-model.json)) | modeled |
| Altered data never pays | Five forged claims rejected by Ethereum; tampered files and transactions refused offline; mutation tests catch 15/15 emulated implementation defects | observed |
| It generalises | An independent MerkleDistributor adapter, built from the spec alone, 27/27 end-to-end checks; all 62,258 Polygon zkEVM pre-certificate withdrawals rebuilt from public bridge logs, root identical to the one Ethereum recorded (13,271 unclaimed) | local chain; observed, mainnet reads |

Raw results: [`docs/results/`](docs/results). How each class is produced: [Benchmarks](docs/BENCHMARKS.md),
[Walkaway Test](docs/WALKAWAY.md), [Engineering review](docs/ENGINEERING-REVIEW.md).

## Why TapeOut is central

| TapeOut part | Role |
|---|---|
| **DeWEB container** | Holds the whole package: app, emergency page, 65 tree segments, redeemer index, CLI, reader, SDK, examples, docs, manifest |
| **SiteRegistry and chunk contracts** | Every file stored on X Layer in 24 KB immutable chunk contracts with its SHA-256 |
| **TapeKit** | Serves the package to ordinary browsers, checking every byte against its on-chain hash |
| **Own processor** | "Afterlight" (#494), supply cap 1: it can only ever have circuit #1, so nobody can publish a look-alike under it |
| **AfterlightSeal** | Takes the circuit for good, so nobody (us included) can change files; pins the manifest and the Lifeboat |
| **Lifeboat** | An index of every file's chunk contracts, so the package can be rebuilt even if SiteRegistry, names or gateways change or disappear. Reusable for any TapeOut site |

Why not only conventional hosting, IPFS or Arweave: [COMPARISON](docs/COMPARISON.md). In short, TapeOut gives an
executable package retrievable with nothing but EVM JSON-RPC, under an on-chain name and a seal nobody controls;
Arweave is a good second copy ([PRESERVATION](docs/PRESERVATION.md)).

## Limits, plainly

- The package lives on X Layer. If X Layer stops, use a saved capsule or a copy elsewhere (mirrors, Arweave); both
  verify against Ethereum the same way.
- TapeOut's admin keys can upgrade SiteRegistry, the container logic and the factory. The seal does not stop that;
  it stops anyone changing files through the normal path. Such a change is detected (pinned manifest) and the original
  bytes stay recoverable through the Lifeboat ([UPGRADEABILITY](docs/UPGRADEABILITY.md)).
- Claims need an Ethereum node and gas; what is claimable is decided by each protocol's contract, never by Afterlight.
- Polygon zkEVM is partial: ordinary pre-certificate withdrawals are fully rebuilt and verified but not yet searchable in
  the app; shutdown-certificate payouts need the list of addresses holding value at shutdown, which only a chain replay
  or Polygon can provide ([POLYGON-ZKEVM](docs/POLYGON-ZKEVM.md)).
- Afterlight does not make every asset recoverable; a protocol must meet the [prerequisites](docs/PROTOCOLS.md).
- Capacity was measured against simulated providers; public providers under thousands of simultaneous users are
  untested by design.

## Release

| | |
|---|---|
| Version | package release 1.0.1 (app, emergency page, docs); CLI `afterlight --version` 1.0.0 and SDK `afterlight-sdk@1.0.0` unchanged (the bundle in the package is byte-identical to npm) |
| Manifest SHA-256 | `0x32d018f3bbc7d00e9092b13b6e79e04ba8ae6e78b649855c50ad0ea9b49131b9` (114 files; every file identical through rpc.xlayer.tech and dRPC at X Layer block 77,902,095). 1.0.0 was `0xac0c2b5de973c4f5d8c1749bf8f2c8cf8d9f9b265abb77c077d2fa87b8863cec`; 1.0.1 corrects statements that went stale when npm was published |
| Lifeboat | head `0x183196be172dc4dd36e62d337d5a947654a0fcc5`, index SHA-256 `0xb8b1f09db070bd597e1276ac6706490fa25182a1994b25a52f792d26a9d0af75` (2,632 chunk contracts) |
| Seal | not yet; once sealed, the seal address and the recovery card are added here and anchored on Ethereum |
| Checked against 1.0.1 | mainnet walkaway (20.0 s, forged claims rejected); `/?lite` first visit (22 s); stranger's cold start and combined failures (see `docs/results/lifeboat/`). Against 1.0.0 (same code): phone, wallet hand-off, SDK example from npm, from the GitHub Release and from the rebuilt package, archive copy with X Layer blocked |
| Public artifacts | npm [`afterlight-sdk`](https://www.npmjs.com/package/afterlight-sdk) 1.0.0; GitHub Releases [v1.0.0](https://github.com/Femtech-web/Afterlight/releases/tag/v1.0.0) and v1.0.1 (`scripts/release/build.mjs`, with `SHA256SUMS`) |

## Reproduce

```
npm ci --ignore-scripts
npm test                                                 # format, Lifeboat, RPC, capsule, SDK and transaction tests
node --import tsx scripts/build/package.ts               # the whole package, deterministically
node build/package/afterlight.mjs verify --dir build/package   # 65/65 roots rebuilt and accepted by Ethereum
node --import tsx scripts/verify/rebuild-raw.ts          # 65/65 from raw blast.io files
node --import tsx scripts/verify/mutants.ts              # mutation tests against both verifiers
node --import tsx independent/merkle-distributor/src/e2e.ts   # the independent adapter, 27 checks
node --import tsx scripts/lifeboat/local-chain.ts …      # then scripts/lifeboat/combined-failure.ts (see the script headers)
node --import tsx scripts/bench/mass-recovery.ts         # mass recovery, simulated providers (Node 22)
node --import tsx scripts/walkaway/run.ts --preset mainnet --url https://1-2-494.tapekit.org/ --address 0x007fee34d1095c8b6be44a9030bf6305ea366848
(cd contracts/evm && forge test)                         # own processor, seal and Lifeboat fork tests
```

Start with [Getting started](docs/GETTING-STARTED.md) and [How it works](docs/HOW-IT-WORKS.md). Afterlight is
independent and not affiliated with Blast, Polygon, TapeOut or X Layer. MIT licence.
