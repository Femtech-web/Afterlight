# Engineering review: verification, independence and recoverability phase (2026-12-06)

What was built, what is proven, what is not, and what we decided against. Raw evidence is under
[`docs/results/`](results).

## 1. Own TapeOut identity

- **Built:** a `processor` deploy step that creates Afterlight's own processor ("Afterlight", supply cap 1, mint
  price 0) and pays its single NAND in BEM; approvals are exact amounts. Nothing is published under another
  project's processor.
- **Proven (fork):** the whole deploy path through the script (processor #491, circuit #1, container, name). Supply
  cap 1 counts mints, so after the tape-out burned the NAND nobody, us included, can mint again or tape out a second
  circuit (`AfterlightProcessor.fork.t.sol`). The circuit and transistor beacons have renounced owners.
- **Cost:** 0.10 BEM + 0.01 BEM, 0.0013 OKB tape-out, 0.08 OKB container. BEM on X Layer is the official BSC token
  bridged over LayerZero; X Layer has no pool for it.
- **Unexpected:** the transistor mint is paid in BEM and is not payable; `createCPU` takes `(supplyCap, mintPrice)`
  in that order. Both found by tracing on the fork.

## 2. Lifeboat (recoverable, not only detectable)

- **Built:** an index of every file's chunk contracts (`ALB1`), stored as STOP-prefixed data contracts with a head
  (`ALH1`), pinned by SHA-256 in the seal; a strict reader; a deploy step that proves the index against the local
  package before and after deployment; CLI `--seal` / `--processor` sources; the app falls back to the store, then
  the Lifeboat.
- **Proven:** on a fork with live state, after the container rewrites and removes a file and SiteRegistry's code is
  deleted, the original chunks keep their code hash and return the original bytes. On mainnet, the same file reads
  the same way through SiteRegistry and through its chunk contracts (Fusebox's live site; 3 public RPCs).
- **Proven end to end (fork, own processor, sealed):** full publish (86 files, 2,568 chunks), Lifeboat index 57,339 B
  in 3 data contracts (12.6M gas), whole-package read-back through it in 3.2 s. With SiteRegistry pointed at other
  code, or with its code deleted, the store path refuses and the Lifeboat still verifies 65/65 roots on Ethereum and
  simulates a real claim; after the container rewrites `index.html`, the store serves the new bytes (flagged) and the
  Lifeboat returns the original. A lying RPC is refused for its own reason in six ways (missing chunk, non-STOP code,
  one flipped bit, another file's chunk, altered index, impostor seal), with an honest-proxy control that recovers;
  a decoy seal is refused. In a clean browser the app recovers through the Lifeboat in 14 s, including when it was
  asked for the normal path and SiteRegistry had no code.
- **Our own false pass, caught:** the first demo run marked all tamper cases "refused", but they had failed because
  the harness blocked its own proxy (synchronous child process). Each negative case now must fail with its expected
  message, and a control case must succeed. The first walkaway run of the Lifeboat mode also loaded a stale page from
  an old local server; it was discarded and rerun against the right build.
- **Unexpected:** a decoy seal (genuine code, other pins) would have been accepted by the CLI's `--seal` path; the
  reader now also requires the processor to report the seal as the circuit's holder. dRPC refuses JSON-RPC batches
  larger than three; the RPC pool now splits refused batches.
- **Not claimed:** survival of X Layer itself.

## 3. Verification and mutation testing

- **Built:** 15 emulated implementation defects (leaf hash, pair order, dropped record, amount, redeemer order,
  partition, prefix length, varint, duplicate, header count, gzip trailing bytes and second member, redeemer index,
  stale hash, non-canonical manifest), each producing a package whose hashes are all consistent.
- **Result:** the clean-room verifier caught 12 of 15. It accepts non-minimal varints, and only warns about a
  missing redeemer-index pair and a non-canonical manifest. Our CLI caught 13 before this phase and **15 after two
  fixes** (strict single gzip member; redeemer index must equal the segments' redeemer lists).
- **What matters most:** every defect that would change which claims are valid is caught by both verifiers, offline
  or via Ethereum. The misses only affect byte-exact reproducibility or a redeemer's ability to find an account.

## 4. Transaction flow

- Full table: [TX-SECURITY](TX-SECURITY.md).
- **Fixed:** `chainId` is sent with the transaction; the claim button cannot send twice; simulations and receipts
  are asked of two independent providers and only a real disagreement is reported (an unanswering provider is not a
  disagreement: this exact mistake was caught in browser testing before release).
- **Holds by design:** the only destination is one of Blast's two BlastExit contracts (compiled in), value is zero,
  the wallet must be the account or a listed redeemer, and status is re-read before sending. A lying RPC can delay or
  mislead; it cannot redirect funds.

## 5. Performance

- Full verification of all 65 trees with Ethereum checks: **72.7 s → 9.4 s** on the same machine and network (original code rebuilt from `e5abb9d` and timed side by side): 4.9× from 8 worker threads, the rest from overlapping the 65 Ethereum calls. The mutation suite still catches 15/15 with the parallel CLI.
- Lifeboat retrieval is about as fast as the normal path on mainnet (provider-dependent).

## 6. Generality

- **Built:** `@afterlight/sdk` with one adapter interface and a shared `recover` that enforces destination, value,
  chain, sender, fresh status and simulation. Blast and Polygon zkEVM both run through it against Ethereum.
- **Prerequisites** a protocol must meet are listed in [ADAPTERS](ADAPTERS.md); Abstract fails them, Polygon zkEVM
  meets them only per user.
- **Independent adapter:** an agent with no access to our adapters, CLI or app built a `merkle-distributor-v1`
  adapter (the 2020 Uniswap MerkleDistributor design) from ADAPTERS.md, FORMAT.md and the SDK interface alone, and
  ran it end to end on a local chain: 25/25 checks, including a real claim, forged claims, capsules and a doctored
  package. It found 15 gaps. The most important was real: `assess` checked the transaction against the
  entitlement's own contract address, so an adapter that trusted a package for that address could be pointed at an
  attacker's distributor. Fixed: adapters declare their payout contracts; `assess` refuses anything else and any
  destination without contract code (including EIP-7702 delegations); `recover` reports a refused entitlement
  without dropping the others; `openPackage` enforces the path rule. The agent then moved its adapter to the new
  interface: **27/27** ([report](../independent/merkle-distributor/REPORT.md),
  [our response](../independent/merkle-distributor/RESPONSE.md)).
- **Format limits it exposed** (planned for 1.2): one tree layout and a free-text leaf, one record per account,
  platform-dependent gzip header bytes.

## Release hardening (12-07)

- **Combined failures (release-critical).** Built a local chain that holds the mainnet Lifeboat (every chunk computed
  from a byte-verified copy of the package), the seal (deployed only on a fork) and the processor's `ownerOf` path,
  then injected: SiteRegistry gone, a lying node first, a dead node, the only honest node slowed and rate-limited,
  blast.io, TapeOut's gateway, GitHub and the public X Layer endpoints blocked, the page opened from a saved file.
  Reader, CLI, page and emergency page recover; with no honest node, a deleted chunk or Ethereum unreachable, each
  refuses, says why, and offers no claim ([results](results/lifeboat/)).
- **Found by that test, fixed:** the CLI (and, by code review, the published page) trusted the first node's view of
  the seal, so a liar made them refuse the genuine one (D25); the reader gave up when the honest node said "busy"
  instead of waiting (now backs off; error replies count as busy, not as lies); a dead node held a refusal for the
  whole five-minute budget (now two tries, D26). Also found: forking mainnet live made rpc.xlayer.tech's CDN refuse
  459 requests, so later runs use the local chain (D30).
- **Mass recovery.** Retrying longer had raised tolerance, not capacity: one honest provider at 200 calls/s and ~45
  calls per user bound 1,000 users to minutes. Capacity comes from fewer X Layer reads per user and more independent
  sources: verified mirrors (D27). Address-specific partial retrieval would cut a user's download from ~0.9 MB to tens
  of KB, but needs a new package format and republishing 60 MB (~0.27 OKB); deferred to the next format version.
- **Smaller and two interfaces.** WASM core 50.9 → 14.9 KB; main page 643 → 599 KB; an emergency page without a
  framework (122 KB) over the same code (D28).
- **Before signing.** `checkClaimTx` and `afterlight check-tx`; both pages check their own transaction before the
  wallet sees it; a mock wallet test records exactly what each page hands over (D29).
- **Discovery.** Redeemer-side discovery and `discover()` in the SDK (D21).
- **Polygon.** Ordinary pre-certificate withdrawals rebuild from public bridge logs, checked by Ethereum (benchmarked on
  a slice; the full pass is modeled at ~2.9 h); certificate exits need the set of addresses holding value at sunset
  ([POLYGON-ZKEVM](POLYGON-ZKEVM.md)).

## Product finalisation (12-07)

- **One product, five audiences.** The single self-contained page now has views for recovery, developers,
  protocols, Lifeboat, docs and verification, routed by the URL fragment so a saved copy, a gateway and the Lifeboat
  all keep working (D31). Every demonstration says what it is: live on mainnet, simulated in the browser, or recorded.
- **Working entry points, not descriptions.** Developers: the real SDK runs in the page (discover, assess, capsule,
  check), and `examples/wallet-integration.mjs` runs from a copy of the package and from the npm tarball in an empty
  folder. Lifeboat: Afterlight's own Lifeboat rebuilt in the browser from mainnet chunk contracts in about 5 s; any
  TapeOut site inspected live (COIN-OP: 143 files, index built in the browser; its SHA-256 equals the one pinned in
  the earlier fork experiment). Proof: seven checks run in the page.
- **Found and fixed:** TapeKit's gateway sandboxes every non-root path on a first visit, so a direct link to the
  emergency page never booted; `/?lite` and a download button (D33). The CLI printed unsigned transactions without the
  pre-signing check (D34). The docs reader rendered no page-level heading (accessibility).
- **Distribution without a server:** SDK bundle, example and all docs are files of the package (D32); npm and GitHub
  Release artifacts are built reproducibly and wait for the maintainer's credentials.

## 7. Rejected

ZK archive-validity proofs (save seconds once, help no claim, add trust), erasure coding within one chain, Ethereum
calldata as storage, Brotli/zstd, precomputed Merkle nodes, circuits that decide nothing. Reasons and numbers:
[TECH-SELECTION](TECH-SELECTION.md).

## 8. Open

- Mainnet publication under Afterlight's own processor, the mainnet Walkaway Test through TapeKit's gateway, and
  sealing all wait on approval and funding.
- Polygon zkEVM full coverage needs Polygon to publish its exit certificate.

---

# Phase review: bootstrap, portability, measurement and readiness (2026-12-06 afternoon)

**A. What we built (simply put).** A pocket reader that lives on X Layer itself and can rebuild the whole app from a
small card; a way to carry the entire package as one file and check it anywhere; a fair stopwatch for verification;
a written map of every promise and how it is checked; and a funding path that turns the publisher's tokens into
exactly what the deploy needs.

**B. How it works.** `tools/lifeboat.mjs` (10.2 KB, Node, no dependencies) reads the seal's Lifeboat pins, rebuilds every
file from chunk contracts and accepts the result only if the manifest matches the card's hash; it ships inside the
package, so it is one immutable chunk on X Layer. `scripts/deploy/xlayer.ts card` prints the recovery card after sealing.
`scripts/lifeboat/portable-export.sh` writes a deterministic tar (sorted names, zeroed times and owners) and verifies a
restored copy with X Layer unreachable. `afterlight verify --sequential` reproduces the one-at-a-time schedule.
`scripts/deploy/fund-publisher.ts relay` converts funds through Relay with strict checks.

**C. Why this approach.** A card with the manifest hash makes the reader independent of every registry and of the
seal's code (no Keccak needed in the reader); storing the reader as a package file reuses the chunk mechanism instead
of adding a contract. A deterministic tar needs no new tool and verifies with what is already in the package. Rejected:
an on-chain registry of releases (more trust, no gain), multiple storage networks (resilience only if independent
parties keep copies), a "readiness" SaaS (no evidence of recurring demand).

**D. Independently proven (reproducible).**
- Verification speed, like for like (same package, M1 Pro, network): original code 46.3 s computation / 72.7 s with
  Ethereum; current 9.4 s / 9.4 s ([verify-modes](results/verify-modes.json)); mutation suite still 15/15 with the
  parallel CLI ([mutants](results/mutants/2026-12-06-parallel-cli.json)).
- Portable copy: 60.5 MB archive, same hash when rebuilt; restored copy verified 65/65 on Ethereum with X Layer,
  TapeKit, GitHub and blast.io unreachable; real claim simulated ([portable-export](results/lifeboat/portable-export.json)).
- Lifeboat on unrelated live sites, read-only: 143/143 files of COIN-OP rebuilt without SiteRegistry, matching its
  recorded hashes ([any-site](results/lifeboat/)).
- Publisher control: signed statement recovers to `0x9702…A877` ([publisher-control](results/publisher-control.json)).
- Fresh-user bootstrap from the card: see `results/lifeboat/fresh-bootstrap-*.json` (fork, SiteRegistry deleted).

**E. Inconsistencies and surprises.**
- The earlier "83 s → 9 s" mixed a loaded machine with a different schedule; the fair figure is 72.7 s → 9.4 s.
- `verify --dir` failed outright when X Layer was unreachable (it insisted on reading the seal); fixed: it reports the
  seal as unreachable and relies on `--pinned`.
- The fork died with the session and took the sealed rehearsal with it; anvil now persists state to disk.
- OKX's RPC caps log queries at 100 blocks, so discovering DeWEB sites by events is impractical; walking processors works.
- The independent verifier predates FORMAT 1.1 and only warns on two strictness rules.

**F. Relevant prior work.** Reproducible-builds practice (deterministic archives); content addressing (IPFS/Arweave);
ETHBEAT's walkaway test and CROPS guide (judgment-based); TapeOut's TAP-10 fail-closed rule and the open "Release
Manifests" discussion; ZKsync Lite's published snapshot and proof generator (the best operator-side practice).

**G. Proposed solutions and trade-offs.** Ship the card everywhere people already look (README, submission, TapeOut
name, printable). Optional replicas of the deterministic archive by independent parties (no integration needed; same
verification). After the hackathon: scheduled claimability attestations (sample unclaimed leaves, rebuild from X Layer
only, simulate on Ethereum, append to a separate logbook container) and an adapter for Agglayer exit certificates.

**H. Fundamental limits.** X Layer's disappearance (capsules and copies only); payout contracts their owners can pause
or upgrade (Polygon's); data never published or preserved; nobody can guarantee a copy is kept.

**I. Next decisions.** Approve mainnet publication once funded; then, separately, sealing. Decide whether the card
should name the processor "Afterlight" (current) or a release name such as "Afterlight · Blast".
