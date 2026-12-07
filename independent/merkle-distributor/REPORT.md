# Independent adapter: Uniswap-style MerkleDistributor (`merkle-distributor-v1`)

Written by an independent agent from the public spec and interface only; saved here by the maintainers because the
agent's sandbox could not write report files. Responses to each gap: [RESPONSE.md](RESPONSE.md).

A clean-room Afterlight recovery adapter for a protocol Afterlight had not supported, built only from
`docs/ADAPTERS.md`, `docs/FORMAT.md`, `packages/sdk/src/{adapter,package,index}.ts`, `packages/core/src/*` and the
engine's export list. I did not read the Blast or zkEVM adapters, the CLI, the web app, scripts, contracts, the
Python verifier, private notes or `docs/results`.

Result: **25/25 end-to-end checks pass** on a local anvil chain (`results.json`). The spec and interface were
enough to build a working adapter. The gaps below are the places where I had to make a decision the documents
do not make, or where a guarantee the documents describe does not hold for a new protocol without extra work
in the adapter.

## What I built

| Path | What |
|---|---|
| `contracts/MerkleDistributor.sol` | The 2020 design: immutable `token` and `merkleRoot`, claimed bitmap by index, `claim(index, account, amount, proof)` callable by anyone, pays `account`; sorted-pair proof check inline. |
| `contracts/TestToken.sol` | Minimal ERC-20 (`TST`, 18 decimals). |
| `foundry.toml` | solc 0.8.24, `offline = true` (no compiler download). |
| `src/claims.ts` | Seeded claim list: 20,000 claims, sequential indexes, random accounts and amounts (1 wei to 10,000 TST), derived from `keccak256(tag ‖ seed ‖ i)`. Also computes Uniswap's own tree layout, used only as evidence. |
| `src/package.ts` | Builds an `afterlight-package/1` package with `@afterlight/core` (`encodeBody`, `encodeHeader`, `buildStandardTree`, `manifestBytes`). |
| `src/adapter.ts` | `merkleDistributorAdapter(config): RecoveryAdapter<PackageReader>`: `find`, `status`, `transaction`, `verify`, `toCapsule`, `fromCapsule`. |
| `src/host.ts` | The caller's side: folder reader confined to the package folder, a strict single-member gunzip for `openPackage`, and an `EthReader` over viem. |
| `src/e2e.ts` | Starts anvil on 8560, deploys, funds, writes the package, reopens it with `openPackage`, runs every check, writes `results.json`, stops anvil. |
| `afterlight-package/` | The generated package (`afterlight.json` + `data/merkle-distributor/local-distributor/t00.afs`). |
| `build/claims.csv`, `build/SHA256SUMS` | The raw claim list and the checksum list hashed into `source.rawChecksumsSha256`. |

### Package choices (the claim set)

| Field | Value | Why |
|---|---|---|
| `adapter` | `merkle-distributor-v1` | The original design: no deadline, no sweep, no owner. |
| schema 1 field `a` | claim `index` | Mirrors the leaf order `(index, account, amount)`. |
| schema 1 field `b` | `amount` (the asset) | `assets: [{ symbol: "TST", field: "b", decimals: 18, token }]`. |
| `list` | always empty | The adapter rejects a non-empty list. Costs 1 byte per record. |
| `leaf` | `keccak256(abi.encodePacked(uint256 a, address account, uint256 b))`, single hash | As the contract computes it. |
| `tree` | `openzeppelin-standard` | Layout of FORMAT.md §5 steps 1–4 applied to the single-hash leaves. The contract's sorted-pair check accepts any layout, so I deployed with this root. See gap 3. |
| `partition` | `{ by: "address-prefix-bits", bits: 0 }` | The contract has one root, so there is one tree and one segment. See gap 2. |
| `implementation` | `0x000…000` | Not a proxy. Zero is what the ERC-1967 slot reads on a non-proxy. See gap 12. |
| `chainId` | 31337 (anvil default; `CHAIN_ID` env to change) | Avoids building chain-1 transactions against local addresses. |

The segment holds 20,000 records: 678,616 raw bytes, 631,979 bytes gzipped (random addresses do not compress).
Proofs are 15 hashes long.

### Adapter design

- **Trusted config, never taken from the archive or a capsule:** `{ chainId, contract, root? }`. Every entry point
  (`status`, `transaction`, `toCapsule`) rejects an entitlement for another adapter, chain or contract. It also
  rejects one whose assets disagree with its claim arguments, whose `senders` is not `"anyone"`, or whose `payout`
  is not `account`.
- **`find`** requires exactly one matching claim set and a single segment for tree 0. It decodes the segment
  strictly (core), requires an empty list and unique indexes, and rebuilds the tree. The rebuilt root must equal
  both the header root and the manifest root, and also `config.root` when one is pinned. It then builds the proof
  and checks that it reaches the root. Without a pinned root, the root travels in `e.claim.root` and `status`
  checks it against the chain. This follows the ADAPTERS.md rule "a value it will check on chain in status". The
  decoded tree is cached per `PackageReader`.
- **`status`** checks, in order: chain; `merkleRoot()` equals the proven root; `token()` equals the asset token;
  `isClaimed(index)`; the token's `symbol()` equals the displayed symbol; the distributor's balance is at least
  `amount`. A target that does not answer as a distributor is reported as not claimable.
- **`transaction`** is a zero-value `claim(index, account, amount, proof)` to the configured contract.
- **`verify`** checks the whole archive, then chain, root, token, symbol, decimals and balance. It also reports
  `fundedForEveryListedClaim` (balance ≥ total listed) for information only.
- **Capsule** `afterlight-capsule/merkle-distributor-v1`: `{ format, chainId, contract, token, symbol, account,
  index, amount, root, proof }`, with integers as decimal strings. `fromCapsule` requires exactly these keys, valid
  types, the configured chain and contract (and pinned root, if any), and a proof that reaches the root. `token`
  and `symbol` cannot be checked offline; `status` checks them on chain.

## Reproduce

    cd /Users/mac/work/web3/X-Layer/afterlight
    (cd independent/merkle-distributor && forge build)
    node --import tsx independent/merkle-distributor/src/e2e.ts            # about 7 s; starts and stops anvil on 8560
    npx tsc -p independent/merkle-distributor/tsconfig.json --noEmit       # typecheck, clean

The run refuses to start if something already answers on port 8560, and it kills anvil in `finally`. The
optional environment variables are `CHAIN_ID` (default 31337) and `CLAIMS` (default 20000). Deployments are
deterministic on a fresh anvil (token `0x5fbd…0aa3`, distributor `0xe7f1…0512`). Two runs on this machine
produced the same manifest SHA-256, `0x70af7c4c…cc3d`. The run uses only anvil's public development keys.

## Results (`results.json`)

| # | Check | Result |
|---|---|---|
| 1 | Package written, reopened from the folder with `openPackage` (canonical manifest, segment SHA-256) | PASS |
| 2 | Package root equals the deployed `merkleRoot()` | PASS |
| 3 | `verify()`: archive and contract agree (root, token, symbol, decimals, funded) | PASS |
| 4 | `find`: listed account → exactly one entitlement with its index and amount (cold 248 ms for 20,000 leaves, warm < 1 ms) | PASS |
| 5 | `recover` from the account: claimable, simulation ok | PASS |
| 6 | `recover` from an unrelated third party: claimable, simulation ok | PASS |
| 7 | Address not in the list: no entitlements | PASS |
| 8–13 | Forged claims (amount + 1, wrong index, flipped proof bit): each reverts in simulation with `MerkleDistributor: Invalid proof.`, and each is refused offline by `fromCapsule` | PASS ×6 |
| 14 | Real claim sent by a third party on anvil: the account's balance rose by exactly `amount` (7061.32… TST), the distributor fell by `amount`, the sender got nothing (gas 92,121) | PASS |
| 15 | After the claim, `recover` shows claimed and not claimable, with no simulation | PASS |
| 16 | After the claim, replaying the same calldata reverts on chain (`Drop already claimed.`) | PASS |
| 17 | Capsule round trip: `toCapsule` → JSON → `fromCapsule` → `assess` is claimable and simulates | PASS |
| 18 | Tampered capsules refused by `fromCapsule`: amount, index, account, proof bit, proof dropped, root, contract, chainId, extra field | PASS |
| 19 | A capsule with a tampered `symbol` passes `fromCapsule` (the leaf does not commit to it) but `status` refuses it | PASS |
| 20 | Adapter pinned to the on-chain root finds the same entitlement | PASS |
| 21 | Adapter pinned to another root refuses the package | PASS |
| 22 | Doctored package (one amount ×1000, re-rooted, self-consistent manifest): `find` returns it, but `status` refuses (root mismatch), the raw call reverts, and the pinned `find` refuses | PASS |
| 23 | Evidence: a two-member gzip segment is accepted with node's gunzip and refused with the strict inflate | PASS |
| 24 | Evidence: `assess` reports simulation ok for a call to an address with no code | PASS |
| 25 | Evidence: Uniswap's own tree layout gives a different root for the same 20,000 leaves (`0x1926…66ff` vs `0x760c…8d32`) | PASS |

Checks 23–25 pass when the gap is reproduced; they show a problem, not adapter correctness.

## Gaps, ambiguities and friction (most important first)

1. **The payout contract and chain have no trust rule, so `assess`'s destination check is circular.**
   ADAPTERS.md requires that the *commitment* not come from the archive alone. It says nothing about the
   *contract address* or *chain*, and `assess` checks `transaction.to == e.contract`, where `e.contract` comes from
   the entitlement itself. If an adapter takes the contract from the manifest or a capsule, this can happen: an
   attacker deploys their own distributor with a root over invented amounts, then ships a package or capsule naming
   it. `find` and `fromCapsule` prove the leaf, `status` finds the root accepted on that contract, the simulation
   succeeds, and the user is shown an entitlement that does not exist and asked to sign a call to the attacker's
   contract. My adapter avoids this by taking `chainId` and `contract` only from its constructor and re-checking
   them in every method.
   *Suggestion:* add an obligation to ADAPTERS.md: "the payout contract and chain come from outside the archive and
   capsule (compiled in or confirmed by the user), and `status`/`transaction` reject entitlements for any other
   contract". Better still, have `RecoveryAdapter` expose `contracts(): { chainId, address }[]` and have `assess`
   check `e.contract` against that list instead of against the entitlement.

2. **The address-prefix partition assumes the protocol committed one root per prefix; a single-root contract cannot be sharded.**
   FORMAT.md ties "one segment per Merkle tree" to the partition. A MerkleDistributor has one `merkleRoot`, so `B`
   must be 0: any `B > 0` produces 2^B roots, none of which the contract accepts. A lookup therefore downloads and
   rebuilds the whole tree (632 KB and about 250 ms here; for a UNI-sized list of about 250k claims, several MB and
   a few seconds, and more in a browser or over the Lifeboat). In the OpenZeppelin layout, an address-prefix shard
   is not a subtree either, because leaves are placed by hash. So even sharded records would not let a reader build
   a proof without the rest of the tree.
   *Suggestion:* say explicitly in FORMAT.md that single-root protocols use `bits: 0`. Optionally add an
   internal-nodes file (the `2L − 1` node array, or its top levels) so a reader can shard records by prefix and
   fetch a proof's 15 nodes by range read.

3. **Only one tree layout exists, and the leaf is not machine-readable, so real distributors cannot be packaged and FORMAT §6 cannot be run generically.**
   `ClaimSet.tree` is the literal type `"openzeppelin-standard"`. The contract accepts any sorted-pair tree, but the
   on-chain root was computed with whatever layout the deployer used. Uniswap's own scripts (balance-tree: sorted
   leaves, layer by layer, odd node carried up) give a different root for the same leaves (check 25). Many
   deployments used merkletreejs with `sortPairs`, which is another variant. A package for a real deployed
   distributor must reproduce its layout exactly, and there is no value to name it with. Separately, `leaf` is free
   text. FORMAT §6 step 2 ("rebuild the tree") is defined only for the Blast double-hash leaf of §5, so a generic
   verifier cannot check this package at all. I expect a verifier that implements only §5 to reject it; I did not
   run one.
   *Suggestion:* make `tree` an open, registered set (`openzeppelin-standard`, `sorted-pairs-layered`, …), each
   defined normatively. Add a machine-readable `leafHash` id per claim set (for example `keccak-packed(u256 a, address account, u256 b)`),
   and require readers to reject unknown ids.

4. **`find` cannot reach the chain, so on-chain-confirmed roots stay unconfirmed until `status` runs.**
   The interface comment says entitlements from `find` are "already proven locally against a root the adapter
   trusts", but the documented alternative ("a value it will check on chain in status") means `find`'s output is
   not trusted yet. In check 22, `find` on a doctored package returned an amount 1000× too large. Only `status`
   caught it. A UI that lists `find` results before calling `status` would show the false amount.
   *Suggestion:* either pass an optional `EthReader` to `find`, or add `Entitlement.commitment: { root, confirmed: "pinned" | "pending-status" }`
   and say in ADAPTERS.md that pending entitlements must not be displayed before `status`.

5. **FORMAT.md is normative for Blast only, and there is no template for a new adapter.**
   §2 says `adapter: here blast-exit-v1`, §5 defines only that leaf, §6 step 4 requires `roots(root) == true`
   (a distributor has `merkleRoot()`), and §7 is Blast's claim. Nothing says what a new adapter must specify.
   Non-asset fields have nowhere to be declared: `assets[].field` marks which field is an asset, but "field `a` is
   the claim index" appears only in my free-text `leaf`.
   *Suggestion:* add an adapter registry section with a fixed template: id, leaf, the meaning of `a`, `b` and
   `list`, tree layout, partition, on-chain verification, claim call and revert order, senders and payout. Add an
   optional `fields: { a, b, list }` description to `ClaimSet`.

6. **Schema 1 allows one record per account; distributors key claims by index.**
   Segments require accounts strictly ascending. A MerkleDistributor list may legally contain the same account
   at several indexes (several grants, or merged lists), and such a list cannot be encoded. My synthetic list avoids
   it, and the generator asserts there are no collisions.
   *Suggestion:* a layout or schema that allows equal accounts ordered by `a`, with `find` returning several
   entitlements.

7. **`EthReader` cannot see code or storage.**
   A zero-value call to an address with no code returns `0x`, so `assess` reports `simulation: ok` (check 24). The
   ERC-1967 `implementation` check of FORMAT §6.4 cannot be done through the SDK at all, and with no block tag,
   `status` and the simulation can read different blocks. My `status` avoids the first problem only because
   decoding `merkleRoot()` from `0x` fails.
   *Suggestion:* add `getCode` and `getStorageAt` (and an optional block tag) to `EthReader`. In `assess`, refuse a
   destination with no code.

8. **The gzip strictness FORMAT requires cannot be enforced through `PackageReader.inflate`.**
   FORMAT §3 says readers must reject a second gzip member. `openPackage` takes the caller's `inflate`, and both
   node's `gunzipSync` and the web `DecompressionStream` silently concatenate members (check 23). An adapter only
   sees the inflated bytes. Also, FORMAT caps decompression for `.afi` (64 MiB) but not for `.afs`, whose `rawLength`
   allows 4 GiB. The SHA-256 is pinned, so this affects canonical form more than safety.
   *Suggestion:* export a strict single-member `gunzip(bytes, max)` from `@afterlight/core` and use it as the
   default `inflate`. State a segment cap in FORMAT.md. I used 64 MiB and wrote my own strict gunzip in
   `src/host.ts`.

9. **Manifest paths are untrusted but have no syntax rules.**
   FORMAT.md does not forbid `..`, absolute paths or odd characters, and `openPackage` passes any listed path
   straight to the caller's `readRaw`. A naive folder reader would read outside the package.
   *Suggestion:* restrict paths in FORMAT.md (relative, no `..` segments, no leading `/`, a small character set)
   and reject the others in `openPackage`. My folder reader refuses paths that leave the folder.

10. **Entitlements are plain data, and nothing says methods must re-validate them.**
    `transaction` and `status` accept any object. An entitlement whose `assets[0].amount` differs from the claim
    arguments would display one amount and claim another.
    *Suggestion:* state in ADAPTERS.md that every method treats `Entitlement` as untrusted input, or have the SDK
    brand the entitlements produced by `find` and `fromCapsule`.

11. **Asset display data is neither committed nor complete.**
    `Entitlement.assets` has no `decimals` (the manifest does), so neither an entitlement nor a capsule can be
    formatted by itself. `symbol` is not in the leaf. ADAPTERS.md does not say who confirms it, and a capsule with a
    tampered symbol passes `fromCapsule`; my `status` catches it (check 19).
    *Suggestion:* add `decimals`, and require `status` to confirm the token address and symbol on chain.

12. **`implementation` is required but has no value for "not a proxy".** I used the zero address.
    *Suggestion:* make it optional, or define zero to mean "not a proxy".

13. **`verify` has no defined meaning.** It is unclear what `ok` must cover. Here "funded for every unclaimed
    claim" would need 20,000 `isClaimed` calls through `EthReader`, so I report balance ≥ total listed for
    information only (it turns false after the first claim). *Suggestion:* list `verify`'s minimum checks in
    ADAPTERS.md.

14. **SDK and core packaging.** `@afterlight/sdk`'s only entry point re-exports `blastAdapter`, `zkevmAdapter` and the
    engine. A third-party adapter that needs only the types, `assess`, `recover` and `openPackage` loads the Blast
    and zkEVM packages too. Core's `decodeHeader` hard-rejects any schema other than 1. "A different leaf is new
    adapter code, not a new format" therefore holds only for leaves over `(address, uint256, uint256, address[])`;
    a new record shape is a core change.
    *Suggestion:* add an `@afterlight/sdk/adapter` subpath export. Make the schema check in `decodeHeader` a
    parameter.

15. **Package bytes are not reproducible across platforms.** Node writes the gzip header's OS byte as 0x13 on macOS
    and 0x03 on Linux. The compression level and zlib version are not fixed either. Rebuilding a package from the
    same raw data on another machine gives a different segment SHA-256 and manifest hash, so a third party cannot
    reproduce a sealed package byte for byte.
    *Suggestion:* pin the gzip header (MTIME 0, OS 255, no name) and the level, or say identity is the decoded
    content.

Minor: ADAPTERS.md asks `status` to check "deadline passed". That does not apply to the original distributor, but
the later `MerkleDistributorWithDeadline` (`endTime`, `withdraw`) would need its own adapter id and a P4 note. The
spec also does not say whether `status` may re-verify the proof. If it does, forged claims never reach simulation
(mine does not, so checks 8–13 exercise the contract itself).

## What I could not do, or did not do

- No real distributor or real claim data was used (local-only rule). The Uniswap balance-tree layout in
  `src/claims.ts` is written from my knowledge of Uniswap's public repository and was not checked against it here.
- I did not add the Uniswap layout as a tree id. It would need a cast around the `tree` literal type, and it would
  not pass any FORMAT §6 verifier (gap 3).
- There are no Foundry unit tests (forge-std is not installed and the build is offline). The contract is exercised
  only through the end-to-end run.
- The real transaction was sent by a third party. The account itself was only simulated, because the synthetic
  accounts have no keys (anvil impersonation would have covered it).
- `verify` does not check `implementation` (`EthReader` has no `getStorageAt`), and it does not prove the contract
  is funded for every unclaimed claim.
- Publishing on TapeOut, the seal and the Lifeboat were out of scope and not exercised.
- I did not run the Python verifier (reading it was out of bounds), so I cannot say how it treats this package.
- forge's lint notes (suggesting assembly keccak) were left as they are.
