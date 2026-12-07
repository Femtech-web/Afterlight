# How Afterlight works, from the problem to the code

Each part starts with a plain explanation ("Simply put"), then how it really works, then where it lives in the code.
Numbers come from [`docs/results/`](results); decisions and their alternatives from [DECISIONS](DECISIONS.md).

---

## 1. The problem

**Simply put.** Imagine a shop that closes. It left your money in a bank vault that will open for you forever, but
the vault only opens with a ticket, and the only place that prints tickets is the shop's website, which will be
switched off next year. The money is safe; the way to reach it is not.

**How it really is.** Blast (an Ethereum L2) shut down on 4 November 2026. Its two `BlastExit` contracts on Ethereum
hold about 9,261 ETH and 8.85M DAI and will pay any valid claim forever: their admin (`authority`) is `0x…dEaD`, they
are unpaused, and they have no expiry or sweep. A claim needs a Merkle proof built from Blast's records
(2,212,140 of them, in 65 trees). Those records were served only by blast.io, which Blast supports until November
2027. 14,653 of the 15,236 accounts worth $100 or more had not claimed when we checked.

Afterlight keeps the **executable** ability to recover: the records, the proof logic, the app and the verifier,
published on X Layer through TapeOut so they outlive blast.io, Blast and Afterlight itself.

## 2. Blast's recovery mechanism

**Simply put.** Blast wrote down a list of "who gets what", squeezed the whole list into one short fingerprint
(a root) and gave that fingerprint to the vault. To get paid you show your line of the list plus a few helper
numbers proving your line is part of the fingerprint.

**How it works.** `claim(user, ethAmount, usdAmount, redeemers[], proof[], root)`. The contract checks, in order:
not paused, the sender is `user` or one of `redeemers`, `root` is one of its accepted roots, `user` has not
claimed, the proof leads from the leaf to the root. The leaf is
`keccak256(keccak256(abi.encode(user, eth, usd, keccak256(abi.encodePacked(redeemers)))))`. ETH and DAI go to
whoever sends the claim (the account or an approved redeemer). Contract 1 splits accounts into 64 trees by the top 6
bits of the address; contract 2 has one tree.

**Code.** `packages/blast/src/{leaf,contracts,roots}.ts` (leaf, ABI, the 65 roots compiled in).

## 3. Polygon zkEVM's mechanism and its limit

**Simply put.** Polygon also has a vault on Ethereum, but its ticket list (about 940,000 exits) sits in a private
cupboard; Polygon's website looks up one person's ticket at a time until the end of 2027.

**How it works.** A claim is `claimAsset` on the Agglayer bridge with two proofs: the exit inside zkEVM's local exit
tree (root `0xf11d…f804`, recorded on Ethereum) and that root inside the rollup exit tree (rebuilt from Ethereum
alone). The exit list itself came from Polygon's exit-certificate tool over zkEVM's final state; only a 1,252-byte
certificate reached Ethereum.

**What we can and cannot do.** A user who still can reach Polygon's API can preserve their own exits now
(`afterlight zkevm-preserve`), and later build and simulate the claim from Ethereum alone (`zkevm-claim`;
demonstrated on a real unclaimed exit with Polygon's site, API and RPCs blocked). An exit that was never preserved
cannot be rebuilt by us: that needs Polygon to publish the ordered exit list (`exit-certificate-signed.json`).
Replaying 33.4M L2 blocks from Ethereum and re-running their tool is possible in principle, impractical here
([POLYGON-ZKEVM](POLYGON-ZKEVM.md)). The bridge is also upgradeable and pausable by Polygon's timelock, unlike Blast.

**Code.** `packages/polygon-zkevm/src/index.ts`, `packages/sdk/src/zkevm.ts`.

## 4. Getting, preserving and shrinking the data

**Simply put.** We photocopied every page of the shop's list, checked our copy against the vault's fingerprints in
five different ways, then packed it into the smallest box that still unpacks perfectly.

**How it works.**
- Mirror: all 12,516 blast.io claim files (348 MB) with checksums and provenance (`scripts/mirror/`).
- Check: 65/65 roots rebuilt by our TypeScript, by OpenZeppelin's library, by Python, against blast.io's own
  4,944,280 precomputed tree nodes, and by asking Ethereum (`roots(root) == true`) (`scripts/verify/`).
- Shrink: each tree becomes one segment (`.afs`): records sorted by address, stored as columns, each address
  written as "how many leading bytes it shares with the previous one" plus the rest, then gzip. 62.5 MB → 57.4 MB.
  Leaf positions are not stored: the tree order can be recomputed (OpenZeppelin's layout puts leaf *i* of the
  sorted hashes at node 2L−2−i).
- Redeemer index (`.afi`, 2.7 MB): "which accounts can this wallet claim for", so a Safe owner finds their Safe.
- Manifest (`afterlight.json`): canonical JSON listing every file's size and SHA-256.

**Code.** `packages/core/src/{segment,varint,manifest}.ts`, `packages/blast/src/redeemers.ts`,
`scripts/build/{blast-package,package}.ts`. Spec: [FORMAT](FORMAT.md).

## 5. Merkle trees and proofs

**Simply put.** Pair up every two lines, write one summary for each pair, pair the summaries, and so on until one
summary is left: the root. To prove your line is in the list you only need the summaries next to your path, about
16 of them for 35,000 lines.

**How it works.** OpenZeppelin's StandardMerkleTree: leaves sorted by hash, each parent is
`keccak256(sorted(left, right))`. The app downloads only your tree's segment (~0.9 MB), rebuilds it on your device
in about a second, and extracts the proof. The proof is checked twice: locally (it must reach the root compiled into
Afterlight) and by Ethereum (simulation).

**Code.** `packages/core/src/merkle.ts`, `web/lib/data.ts` (`findClaims`), `packages/cli/src/main.ts` (`find`).

## 6. Entitlements, redeemers and smart wallets

**Simply put.** An entitlement is "this account may take this much". Some accounts are smart wallets (like a shared
safe with several keys); Blast wrote down which keys may claim for them.

**How it works.** The leaf carries `redeemers[]`. A lookup by an owner's address uses the redeemer index to find the
Safe it may claim for. Whoever sends the claim (account or redeemer) receives the funds, and the page says so before
anything is sent. The app refuses to send from a wallet that is neither.

**Code.** `web/components/claim-card.tsx` (`ClaimCard`, allowed senders), `packages/blast/src/redeemers.ts`.

## 7. Unsigned transactions and simulation

**Simply put.** Before you post a letter, we read it back to you and ask the post office "would this be accepted?"
without actually posting it.

**How it works.** The transaction is `BlastExit.claim(...)` with value 0, to one of two compiled-in addresses, on chain
1 (the wallet gets `chainId: 0x1`). Before showing "Ethereum would pay…" the app simulates with `eth_call` from the
real sender, asked of two independent groups of providers; two different answers are shown as a disagreement, a
provider that does not answer is skipped. Status (`claimed`, `roots`) is read from two providers too. Before sending,
the claim is simulated again from the connected wallet; the button cannot send twice; the receipt is confirmed by a
second provider. "Try a forged claim" sends five altered claims to Ethereum in simulation; Blast rejects each.

**Code.** `web/lib/eth.ts`, `web/components/claim-card.tsx`; review: [TX-SECURITY](TX-SECURITY.md).

## 8. TapeOut: processor, transistor, circuit, container, DeWEB

**Simply put.** TapeOut is a chip factory on X Layer. A *processor* is a product line; *transistors* are parts you
buy for it; a *circuit* is a finished chip (an NFT) made from parts; every chip comes with a *container*, a little
account that can own things, including a website stored on chain (*DeWEB*).

**How it works.**
- Factory `createCPU(name, symbol, story, supplyCap, mintPrice)` costs 0.1 BEM and deploys a processor (an ERC-721
  of circuits) plus its transistor contract (ERC-1155), both behind beacons whose owners have renounced control.
- Minting a NAND transistor costs a 0.01 BEM protocol fee; `tapeout(netlist)` burns it and mints circuit #1.
- The opener creates the circuit's ERC-6551 account (the container) for 0.08 OKB.
- SiteRegistry stores files for a container in 24,000-byte chunks, each deployed as a tiny contract whose code is
  `0x00` (STOP) followed by the data; it never executes, so it cannot change or self-destruct.
- DomainBinding gives the container a name (`1.2.<n>.tape`); TapeKit's gateway serves sites to browsers and checks
  every byte against SiteRegistry's recorded SHA-256.

**Code.** `scripts/deploy/xlayer.ts` (steps `processor`, `circuit`, `open`, `name`, `publish`),
`packages/engine/src/{publish,read}.ts`.

## 9. Afterlight's own processor, and future releases

**Simply put.** We opened our own product line called "Afterlight" that can make exactly one chip, ever. Nobody,
including us, can make a second chip under that name, so nobody can pass off a fake Afterlight chip.

**How it works.** `createCPU(…, supplyCap 1, mintPrice 0)`. The supply cap counts mints, not holdings: after the tape-out
burned the single transistor, `mint` reverts with "supply cap" for everyone (fork test). Both beacons are
renounced, so the processor's rules cannot change.

**What that implies.**
- One processor → one circuit → one container (the opener derives the container from processor and circuit with a
  fixed salt) → one sealed release. A container is a whole file system, so one release can hold several protocols'
  packages, as long as they are written before sealing.
- A future release (new data, a fix, another protocol) is a new processor: 0.11 BEM + 0.0813 OKB plus upload. Old
  releases stay readable forever under their own seal and recovery card; nothing about a new release touches them.
- Anyone else can publish their own package with the open format, SDK and seal contract under their own
  processor. What makes a package "Afterlight-genuine" is not the name but the recovery card (processor or seal plus
  manifest hash) published where people already look.
- Alternative considered: one processor with a larger cap for future releases. Rejected: anyone could mint a spare
  transistor and tape out a look-alike circuit under the same name, and someone would have to guard the remaining slots.

**Code.** `scripts/deploy/xlayer.ts` (`processor`, `circuit`), `contracts/evm/test/AfterlightProcessor.fork.t.sol`.

## 10. The seal: what it guarantees, precisely

**Simply put.** When the package is finished we lock the chip in a glass box with no door. The box can still pay
for the name plate, but nobody can take the chip out or change the files, including us.

**How it works.** `AfterlightSeal` receives the circuit NFT. It has no function that writes to SiteRegistry,
appoints an operator, executes through the container or transfers the NFT; it accepts only this exact circuit; anyone
can renew the name through it. Its immutables pin the processor, circuit, container, name, `manifestSha256`,
`lifeboat` and `lifeboatSha256`.

**Guarantees.** Nobody can change files through SiteRegistry's normal permission path once sealed (13 fork tests). The
pins can never change. **Not guaranteed:** TapeOut's admin keys can still upgrade SiteRegistry, the factory and the
container logic. Such a change is **detected** (the pinned manifest no longer matches) and the original bytes stay
**recoverable** (the Lifeboat). See [UPGRADEABILITY](UPGRADEABILITY.md).

**Code.** `contracts/evm/src/AfterlightSeal.sol`, `contracts/evm/test/AfterlightSeal.fork.t.sol`,
`packages/cli/src/seal.ts` (recognition by masked code hash + holder check).

## 11. Lifeboat

**Simply put.** Every page of our package is glued, permanently, into its own small brick on X Layer. The Lifeboat is
a list of where every brick is. With the list you can collect the bricks yourself, even if the library that
catalogues them closes or changes its catalogue.

**How it works.**
- The index (`ALB1`): for each file, sorted by path: path, size, SHA-256, and the addresses of its chunk contracts. For
  the Blast package: about 57 KB for 2,568 chunks, stored as 3 data contracts plus a head (`ALH1`) that lists them.
- The seal pins the head's address and the index's SHA-256.
- To read: ask the seal for the head, read the parts with `eth_getCode`, check the index hash, then read each file's
  chunks with `eth_getCode`, refusing missing code, code that does not start with STOP, wrong sizes and wrong hashes.
- Why it is enough: chunk contracts never change; the index is pinned by hash; every file is checked against its
  hash in the index and against the manifest whose hash is pinned (or printed on the card).
- Cost: index deployment about 12.6M gas (≈ 0.00025 OKB); reading the whole 60 MB back took 3.2 s on a fork.
- Proven: with SiteRegistry pointed at other code, or deleted, the CLI and the app still recover everything; after
  the container rewrote a file, the Lifeboat still returned the original; a lying RPC is refused six ways; a decoy
  seal is refused.
- Works for any DeWEB site: a live 143-file site (COIN-OP) was rebuilt from its chunk contracts without SiteRegistry,
  every file matching SiteRegistry's recorded hash; its index would be 14.6 KB (read-only demonstration, nothing deployed).

**New users with nothing (the bootstrap).** The *recovery card* is the root of trust: processor (or seal), manifest
SHA-256, and the address and SHA-256 of the reader. The reader (`lifeboat.mjs`, 10.2 KB, no dependencies) is itself a
package file, so it lives on X Layer as one immutable chunk: one `curl` gets it, `shasum` checks it against the card,
`node lifeboat.mjs --processor … --manifest …` rebuilds and serves the app. The manifest's identity comes from the card,
not from any registry; every other file must match the manifest.

**Code.** `packages/engine/src/lifeboat.ts`, `tools/lifeboat.mjs`, `scripts/deploy/xlayer.ts` (`lifeboat`, `card`),
`scripts/lifeboat/{fork-demo,fresh-bootstrap,any-site}.ts`.

## 12. Personal recovery capsules

**Simply put.** Your own ticket, printed and kept in your drawer: about 2 KB that works even if the whole library is gone.

**How it works.** `afterlight-capsule/1` (Blast): contract, account, ETH and DAI amounts, redeemers, proof, root, and
where it came from (manifest and segment hashes). Checking it needs nothing online: the contract must be one of
Blast's two, the root must be Blast's root for that account's tree (compiled in), and the proof must lead from the
recomputed leaf to it. Then Ethereum decides (`roots`, `claimed`, simulation). It holds no secret: everything in it is
in Blast's public data, and Blast's contract pays only the account or its redeemers. Remaining dependencies: an
Ethereum node and Blast's contract. For Polygon zkEVM the preserved exit file plays the same role.

**Code.** `packages/blast/src/capsule.ts`, CLI `lookup --capsule` and `capsule`, app "Save recovery capsule".

## 13. The global recovery capsule (the whole package, portable)

**Simply put.** A copy of the whole library in a box you can carry: 60 MB, checkable anywhere.

**How it works.** The package folder *is* the global capsule: app, all data, CLI, reader, instructions, manifest. Any
copy (a folder, a tarball, a USB stick, an IPFS or Arweave upload) is checked the same way: files against the
manifest, the manifest against the card's hash, every root against Ethereum. Without X Layer, `afterlight verify
--dir … --pinned <card hash>` stands on Ethereum alone.
**The honest distinction:** recovery *from* an existing independent copy works; a *guarantee* that someone keeps a
copy is something no format can give. Optional replicas add resilience only if independent parties keep them.

## 14. The adapter architecture, SDK and CLI

**Simply put.** One engine, many plugs. The engine does storing, sealing, retrieving and safety checks; each plug knows
one protocol's rules.

**How it works.** `RecoveryAdapter` (`packages/sdk/src/adapter.ts`): `contracts` (the only payout contracts, declared
by the adapter), `find`, `status`, `transaction`, `toCapsule`, `fromCapsule`, optional `verify`. `assess` enforces for
every adapter: a declared contract on the right chain, contract code present (not empty, not an EIP-7702 delegation),
zero value, an allowed sender, fresh status, simulation from the real sender. `recover` runs `find` then `assess`,
reporting refusals per entitlement. Blast and Polygon zkEVM both run through it against Ethereum.
The CLI (`afterlight.mjs`, shipped in the package): `verify`, `lookup`, `fetch`, `capsule`, `zkevm-preserve`,
`zkevm-claim`; sources: a folder, SiteRegistry (`--container`) or the Lifeboat (`--seal`, `--processor`).
Prerequisites a protocol must meet: [ADAPTERS](ADAPTERS.md).

## 15. The independent MerkleDistributor adapter

**Simply put.** We asked someone who had never seen our plugs to build a new one from the instructions alone. It
worked, and they found a real flaw in the instructions.

**How it works.** An agent with access only to ADAPTERS.md, FORMAT.md and the SDK interface built
`merkle-distributor-v1` (the 2020 Uniswap design), deployed a distributor on a local chain, packaged 20,000 claims,
recovered, claimed for real, rejected forgeries and round-tripped capsules: 25/25. Its main finding (the SDK trusted the
entitlement's own contract address) was fixed; on the new interface it passed 27/27. It also exposed format limits
(one tree layout, one record per account) now planned for format 1.2.
**Code.** `independent/merkle-distributor/` (REPORT.md, RESPONSE.md).

## 16. Independent verification and mutation testing

**Simply put.** A second person checked our work using only the rule book. Then we broke our own machine on purpose in
15 ways to see whether the checkers notice.

**How it works.** The clean-room Python verifier (`independent/python-verifier`, written from FORMAT.md only)
rebuilds all 65 roots and checks them on Ethereum. The mutation harness (`scripts/verify/mutants.ts`) emulates 15
implementation bugs, each producing a package whose hashes are all consistent (the hardest case). Independent verifier:
12/15. Ours: 15/15 (after two fixes the test exposed). The three the independent verifier lets through:
- non-minimal varints (an encoding with extra padding bytes): it was written against FORMAT 1.0, before 1.1 made
  minimal encoding mandatory; the numbers decode the same, so no claim changes;
- a missing redeemer-index pair, and a non-canonical manifest: it reports both only as warnings.
None of the three changes which claims are valid; they affect byte-exact reproducibility and whether a Safe owner can
find their Safe. They are gaps in that verifier's strictness, not in the package.

## 17. Improvements made along the way (selection)

Exact-amount approvals; verify-before-seal with two operators; account-keyed status; Blast roots compiled in; seal
recognition by code hash plus holder check (decoy seals refused); two-provider simulation that does not mistake
silence for disagreement; strict gzip and redeemer-index completeness; RPC batches that split when a provider refuses
them; negative tests that must fail for their expected reason with an honest control; parallel verification
(72.7 s → 9.4 s on the same machine and network, explained below); `verify` that still works when X Layer is gone.

**The speed-up, precisely.** Same package, machine (M1 Pro, 10 cores) and network, three rounds each
([verify-modes](results/verify-modes.json), plus the original code from commit `e5abb9d`):

| | computation only | with 65 Ethereum checks |
|---|---|---|
| Original CLI | 46.3 s | 72.7 s (the 65 checks one after another add 26.4 s) |
| Current CLI | 9.4 s | 9.4 s |

About 4.9× comes from rebuilding trees on 8 worker threads; the rest from running the Ethereum checks concurrently and
alongside the computation. The checks are the same, and the mutation suite still catches 15/15 with the parallel CLI.
The earlier "83 s" was measured while the machine was busy with other work.

## 18. Proven, unproven, impossible

| | |
|---|---|
| **Proven** | Complete, authentic Blast archive (65/65 roots, five ways, plus Ethereum); recovery without blast.io in a clean browser; claims simulate, forgeries fail; the package rebuilt from X Layer without SiteRegistry, names or gateways; the seal's no-write property; capsules recover with Ethereum alone; Polygon claim rebuilt from Ethereum for a preserved exit; a third adapter from the spec alone |
| **Proven on a fork, to repeat on mainnet** | The cold start from the recovery card alone (reader fetched from its own data contract, whole app rebuilt and served, real claim prepared, five fraud cases refused); the same for an unrelated TapeOut site (COIN-OP) |
| **Not yet proven** | Everything on mainnet (pending funding and approval): publication, the TapeKit gateway serving the app, the cold start from the real chain |
| **Cannot be solved by Afterlight** | X Layer itself disappearing (only capsules and independent copies help); a payout contract that is paused, upgraded away or swept by its owner (Polygon's bridge can be); entitlements whose data was never published or preserved (most Polygon exits); someone keeping a copy forever |
