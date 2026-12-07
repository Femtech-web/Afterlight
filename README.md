# Afterlight

**Blockchain recovery should not disappear with the app or organisation that provided it.**

When a blockchain or app shuts down, its users' money is often still claimable from a contract on Ethereum, but only
with data and a website that the operator stops running. Afterlight is reusable recovery infrastructure that outlives
the app: it preserves the claim data, the logic that rebuilds proofs and the recovery app itself on **X Layer through
TapeOut**, so anyone can still check what is claimable, and the account (or a wallet it approved) can claim, with no
server and no one's permission.

**Blast is the first complete, independently verified case.** Blast's L2 shut down on 4 November 2026. Its BlastExit
contracts on Ethereum still hold about 9,250 ETH and 8.8 million DAI (live figure in the app) and have no programmed
claim deadline, but every claim needs a Merkle proof built from 2,212,140 records that only blast.io served. Afterlight
preserved every record, checked all 65 trees against the roots Blast's contract accepts, and published them on X Layer
mainnet with the app, an emergency page, a CLI, an SDK and these docs.

**▶ Demo video:** [youtu.be/A1fL_-MC0to](https://youtu.be/A1fL_-MC0to)

> **Release 1.0.1 on X Layer mainnet:** `tape://1.2.494.tape` · [https://1-2-494.tapekit.org/](https://1-2-494.tapekit.org/)
> (lightweight page: `/?lite`). Processor `0xeb8fd696dB3659713FDfcd582D676ecFac688fc1` (Afterlight's own, #494),
> container `0xC3A96cdAc3DD79F8B7AC679A79FE5bA64e5D5a42`. Manifest `0x32d018f3bbc7d00e9092b13b6e79e04ba8ae6e78b649855c50ad0ea9b49131b9`
> (114 files, verified through two operators at block 77,902,095). **Sealed** by `0x335663164dadcf6fe79b1df78936d09bcbe3b48e`;
> recovery card: [`deployments/xlayer-card.md`](deployments/xlayer-card.md).

> **Current status (2026-12-07):** release 1.0.1 is **sealed** (seal `0x3356…b48e`) and its recovery card is
> **anchored on Ethereum** (tx [`0xdebcf82d…aaa5dd85`](https://etherscan.io/tx/0xdebcf82da490056f71c17dcab395b4f983aaac3684030bd761f10935aaa5dd85)).
> The docs inside the sealed package were written before sealing and are fixed by the seal: where they say "not sealed" or name
> release 1.0.0 (`0xac0c…3cec`) as the package the seal would pin, the seal in fact pins 1.0.1 (`0x32d0…31b9`). The README
> bundled in `afterlight-sdk@1.0.0` on npm says "not yet published"; that line predates publication. The live page's
> trust line, `afterlight verify` (its `seal` section) and the card below are always authoritative.

## How it works

![Afterlight system design: the package lives on X Layer through TapeOut, your device checks every file and rebuilds the proof, and Blast's contracts on Ethereum accept the root and pay the claim](docs/images/system-design.png)

The package (every Blast record, the app, CLI and SDK) lives on X Layer through TapeOut, sealed so the files cannot
be changed through TapeOut's normal path, with a Lifeboat index for rebuilding it without the registry or gateway.
Your device checks every file against the manifest, rebuilds the proof and asks Blast's own contract on Ethereum,
which pays the claim. The recovery card, anchored on Ethereum, says which package to trust; a saved capsule or the
archive on the GitHub Release works if X Layer is down.

## Use it

| You are | Start here |
|---|---|
| **Someone with funds on Blast** | Open the app → *Recover* → paste your address. You see what you can claim, a proof rebuilt on your device, Ethereum's own simulation and the exact transaction in plain words; save a 2 KB recovery capsule; claim from your own wallet. No seed phrase, no fee, no Afterlight server. *Try it with a real Blast account (read-only)* needs no wallet at all. |
| **A wallet or app developer** | The app's *Developers* page runs the SDK live. Install: `npm install afterlight-sdk` or `sdk/afterlight-sdk.mjs` from the package on X Layer; runnable example `examples/wallet-integration.mjs`. [SDK guide](docs/SDK.md) |
| **A protocol or ecosystem team** | [Protocol onboarding](docs/PROTOCOLS.md): data → adapter → package → validation against your contract → TapeOut → Lifeboat, seal, card. An adapter for a protocol we never saw was built independently from the spec alone (27/27 checks). |
| **A TapeOut developer** | The app's *Lifeboat* page inspects a TapeOut site live (COIN-OP pre-filled) and rebuilds its files from their chunk contracts. [Lifeboat guide](docs/LIFEBOAT.md) |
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
| Recovery at scale | 1,000 users under combined failures: original reader 0%, current 97.1%, with one verified mirror 100% (median 4.8 s); 10,000 users with a mirror 100%. No public mirror is deployed, so this is capacity the design allows, not capacity in service | simulated providers |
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
| **AfterlightSeal** | Takes the circuit for good, so the publisher (us included) can no longer change the files; pins the manifest and the Lifeboat. TapeOut's own contracts stay upgradeable by its admins; see *Limits* |
| **Lifeboat** | An index of every file's chunk contracts, so the package can be rebuilt even if SiteRegistry, names or gateways change or disappear. Reusable for other TapeOut DeWEB sites whose files sit in SiteRegistry chunk contracts, if the index is built while SiteRegistry still lists them (tried read-only on COIN-OP) |

Why not only conventional hosting, IPFS or Arweave: [COMPARISON](docs/COMPARISON.md). In short, TapeOut gives an
executable package retrievable with nothing but EVM JSON-RPC, under an on-chain name and a seal that removes the publisher's write access;
Arweave would be a good second copy; it is supported but not deployed ([PRESERVATION](docs/PRESERVATION.md)).

## Limits, plainly

- The package lives on X Layer. If X Layer stops, use a saved capsule or the portable archive on the GitHub Release
  (tested with X Layer unreachable); both verify against Ethereum. Mirrors and Arweave are supported, but none is
  deployed today.
- TapeOut's admin keys can upgrade SiteRegistry, the container logic and the factory. The seal does not stop that;
  it stops anyone changing files through the normal path. Such a change is detected (pinned manifest) and the original
  bytes stay recoverable through the Lifeboat ([UPGRADEABILITY](docs/UPGRADEABILITY.md)).
- Claims need an Ethereum node and gas; what is claimable is decided by each protocol's contract, never by Afterlight.
- Privacy: finding entitlements happens on your device. Your address goes only to the Ethereum node you use, for the
  status check and the claim simulation. X Layer nodes, the gateway or a mirror see which data segment is fetched
  (one of about 65 trees, each covering tens of thousands of accounts), not the address. Every provider sees your IP
  address, as with any website. The app's shorter wording ("only an Ethereum node sees the address") predates this
  note.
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
| Seal | `0x335663164dadcf6fe79b1df78936d09bcbe3b48e` (AfterlightSeal) holds circuit #1 and pins container, processor, circuit, manifest and Lifeboat. Deployed in [`0x1893a3a4…a04d7d450`](https://web3.okx.com/explorer/xlayer/tx/0x1893a3a47990c4b4d01edf5507e6c13e48b75e45436fdd0798e4965a04d7d450) (block 77,903,588), circuit transferred in [`0xd6168f57…aecacbf38a6`](https://web3.okx.com/explorer/xlayer/tx/0xd6168f57abdd8509b2ceb69eaf0d6b6a3ce1522265a627798722aaecacbf38a6) (block 77,903,596); 0.0000117 OKB in total. Checked through two operators: the seal holds the circuit, its code is AfterlightSeal, every pin matches; the publisher's overwrite and delete of `index.html` and transfer of the circuit all succeeded in simulation one block before the seal and revert now ([evidence](docs/results/seal-mainnet.json), `scripts/verify/post-seal.ts`). What the seal does not stop: TapeOut's admin upgrades ([UPGRADEABILITY](docs/UPGRADEABILITY.md)) |
| Recovery card | [`deployments/xlayer-card.md`](deployments/xlayer-card.md) ([JSON](deployments/xlayer-card.json)): processor, manifest, seal, Lifeboat head and index SHA-256, reader data contract `0x1a873716755d6a6f56ea30d92989a6f46b3398bd` (SHA-256 `0x8865b0cb…a7570e550`). From an empty folder, its printed commands rebuilt all 114 files in 64 s and Ethereum accepted all 65 roots ([evidence](docs/results/lifeboat/release-1.0.1-sealed-checks.json)) |
| Card anchor on Ethereum | [`0xdebcf82da490056f71c17dcab395b4f983aaac3684030bd761f10935aaa5dd85`](https://etherscan.io/tx/0xdebcf82da490056f71c17dcab395b4f983aaac3684030bd761f10935aaa5dd85) (Ethereum block 26,580,654; 0.0000089 ETH): a 0-value transaction from the publisher `0x9702796836EE10DB9906eEcee673D90C1E76A877` to itself whose calldata is the card's canonical JSON (755 bytes, SHA-256 `0x5294bc4f…903e1907`). Checked through two Ethereum nodes and two X Layer operators: calldata equals the card; the same address created processor #494, minted circuit #1 and deployed and handed over the seal; the seal's pins and the reader match the card ([evidence](docs/results/card-anchor.json), `scripts/verify/card-anchor.ts`) |
| Portable archive | `afterlight-package.tar` on the [GitHub Release v1.0.1](https://github.com/Femtech-web/Afterlight/releases/tag/v1.0.1) (61,562,880 bytes, SHA-256 `0x76b90f96da6687e6651c743a734d060c0f753b4b32e3924843fa5255a92719ce`), the whole sealed package in one deterministic file. Tested as a stranger: public download into an empty folder, card read from Ethereum, `afterlight.json` matches it; then with X Layer, TapeKit, GitHub and blast.io unreachable, the archive's own CLI rebuilt all 65 roots (Ethereum accepted every one) and its app recovered a real claim ([evidence](docs/results/lifeboat/archive-from-github-release-1.0.1.json)) |
| Arweave | **not deployed.** Arweave is a supported future distribution option: `scripts/deploy/arweave.sh` and `scripts/verify/arweave-copy.ts` are prepared but have never run, so no Arweave copy and no public mirror exist |
| Checked against 1.0.1 | after sealing: fresh browser through TapeKit shows *Sealed*, the Lifeboat page rebuilds from the seal's pins, *Run all live checks* 7/7; before: mainnet walkaway (20.0 s, forged claims rejected); `/?lite` first visit (22 s); stranger's cold start and combined failures (see `docs/results/lifeboat/`). Against 1.0.0 (same code): phone, wallet hand-off, SDK example from npm, from the GitHub Release and from the rebuilt package, archive copy with X Layer blocked |
| Publication | 1.0.1: 36 transactions, 0.00335 OKB. Superseded Lifeboat heads (genuine but older builds) include `0xadf6d6d4…6bae90b7` (release 1.0.0); only the card above identifies the sealed release. `docs/*.md` in this repository are kept byte-identical to the sealed package, so they still describe the seal as pending (a package cannot contain its own seal); the live page reads the seal from X Layer |
| Public artifacts | npm [`afterlight-sdk`](https://www.npmjs.com/package/afterlight-sdk) 1.0.0; GitHub Releases [v1.0.0](https://github.com/Femtech-web/Afterlight/releases/tag/v1.0.0) and [v1.0.1](https://github.com/Femtech-web/Afterlight/releases/tag/v1.0.1) (app, emergency page, CLI, reader, manifest, SDK, example, recovery card, portable archive; `SHA256SUMS`) |
| Source | tag `v1.0.1-source`: the first commit that includes the package build scripts (`scripts/build/`, previously excluded by a too-broad ignore rule). The `v1.0.1` tag (`7edea83`) is kept as published; it lacks those scripts and an older `docs/RUNBOOK.md`, so it cannot rebuild the package. See *Reproduce* |
| Publisher | holds nothing: after the seal and the anchor, every remaining balance (OKB and BEM on X Layer, BNB and BEM on BSC, ETH on Ethereum) was returned to the owner ([transactions](deployments/funds-returned.json)) |

**Authenticate a card you were given.** Read the anchored card from Ethereum with any node and compare it with yours
(same values, key order aside); the sender must be `0x9702796836EE10DB9906eEcee673D90C1E76A877`, the address that
created processor #494 and the seal on X Layer:

```
curl -s -X POST https://ethereum-rpc.publicnode.com -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"eth_getTransactionByHash","params":["0xdebcf82da490056f71c17dcab395b4f983aaac3684030bd761f10935aaa5dd85"]}' | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const t=JSON.parse(s).result;console.error("from",t.from);console.log(JSON.stringify(JSON.parse(Buffer.from(t.input.slice(2),"hex")),null,1))})'
```

## Reproduce

**The sealed package from source** (tag `v1.0.1-source`). Inputs not in git come from public files: the claim-set list
from the release's `afterlight.json`, and the raw-mirror checksums committed in `docs/results/`.

```
git clone --recursive https://github.com/Femtech-web/Afterlight && cd Afterlight && git checkout v1.0.1-source
npm ci --ignore-scripts && (cd contracts/evm && forge build)
mkdir -p build archive/raw/blast-2026-12-05 && cp docs/results/blast-raw-SHA256SUMS archive/raw/blast-2026-12-05/SHA256SUMS
curl -sL https://github.com/Femtech-web/Afterlight/releases/download/v1.0.1/afterlight.json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>require("fs").writeFileSync("build/claimsets.json",JSON.stringify(JSON.parse(s).claimSets)))'
AFTERLIGHT_BUILD_ID=ARaMWCbz44O1gAUYtGc-t node --import tsx scripts/build/package.ts build/repro
```

From a fresh clone, every code and document file (`afterlight.mjs`, `recover.html`, `lifeboat.mjs`, the SDK, the
example, all docs) is byte-identical to the sealed package. `index.html` differs only in one webpack module ID and one
chunk name, which Next.js derives from the absolute build folder. Built in the original folder, it is identical too,
and so is the manifest (`0x32d018f3…31b9`). The data segments are not rebuilt this way; their correctness comes from
`verify` below: every root rebuilt and accepted by Ethereum.

**Everything else:**

```
npm ci --ignore-scripts
npm test                                                 # format, Lifeboat, RPC, capsule, SDK and transaction tests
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
